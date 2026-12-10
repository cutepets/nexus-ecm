'use client';

import { useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Check, ChevronDown, Filter, Plus, RotateCcw, ScanFace, Search } from 'lucide-react';
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/components/shared/data-table';
import { EmptyState } from '@/components/shared/empty-state';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatCurrency } from '@/lib/utils';
import { useEmployees, useDepartments, useEmployeeBranches } from '@/features/employees/api';
import { useAuthStore } from '@/stores/auth-store';
import type { EmployeeListItem } from '@nexus/shared';
import { EmployeeExcelActions } from '@/features/employees/employee-excel-actions';
import { useFaceStatus, usePurgeFace } from '@/features/attendance/api';
import { employeeDateMarker } from '@/features/employees/employee-date-marker';
import { formatVnd, getPayrollPermissionScope, useCompensations } from '@/features/payroll/api';
import { vnTodayIso } from '@/lib/vn-time';

const EnrollScanner = dynamic(
  () => import('@/features/attendance/enroll-scanner').then((module) => module.EnrollScanner),
  { ssr: false },
);

function initials(name: string) {
  return name
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
}

function formatDateOnly(value?: string | null) {
  if (!value) return '';
  const [year, month, day] = value.slice(0, 10).split('-');
  return year && month && day ? `${day}/${month}/${year}` : '';
}

function formatTenure(joinDate: string, exitDate?: string | null) {
  const toCalendarDate = (value: string) => {
    const [year, month, day] = value.slice(0, 10).split('-').map(Number);
    return year && month && day ? new Date(Date.UTC(year, month - 1, day)) : null;
  };
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
    new Date(),
  );
  const start = toCalendarDate(joinDate);
  const end = toCalendarDate(exitDate ?? today);
  if (!start || !end) return '';
  if (end.getTime() < start.getTime()) return '';
  let months =
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
  if (end.getUTCDate() < start.getUTCDate()) months -= 1;
  if (months < 0) return '';
  if (months === 0) return `${Math.floor((end.getTime() - start.getTime()) / 86_400_000)} ngày`;
  const years = Math.floor(months / 12);
  const remainingMonths = months % 12;
  return [years ? `${years} năm` : null, remainingMonths ? `${remainingMonths} tháng` : null]
    .filter(Boolean)
    .join(' ');
}

function tenureDaysUnderOneMonth(employee: EmployeeListItem) {
  const tenure = formatTenure(employee.joinDate, employee.exitDate);
  return tenure.endsWith(' ngày') ? Number(tenure.split(' ')[0]) : null;
}

function daysUntilExit(exitDate?: string | null) {
  if (!exitDate) return null;
  const toCalendarDate = (value: string) => {
    const [year, month, day] = value.slice(0, 10).split('-').map(Number);
    return year && month && day ? new Date(Date.UTC(year, month - 1, day)) : null;
  };
  const todayText = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
    new Date(),
  );
  const today = toCalendarDate(todayText);
  const end = toCalendarDate(exitDate);
  if (!today || !end || end.getTime() <= today.getTime()) return null;
  return Math.floor((end.getTime() - today.getTime()) / 86_400_000);
}

function formatDateTime(value?: string | null) {
  if (!value) return '';
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

const EMPLOYEE_HIDDEN_COLUMNS: Record<string, boolean> = {
  username: false,
  email: false,
  phone: false,
  gender: false,
  dateOfBirth: false,
  identityCode: false,
  address: false,
  emergencyContactName: false,
  emergencyContactPhone: false,
  taxCode: false,
  hourlyRate: false,
  basicSalary: false,
  spaBonusPercent: false,
  salaryBankName: false,
  salaryBankAccount: false,
  jobTitle: false,
  employmentType: false,
  primaryBranch: false,
  branchAssignments: false,
  workScheduleAssignments: false,
  exitDate: false,
  accountEmail: false,
  accountRoles: false,
  accountStatus: false,
  lastLoginAt: false,
};

const WORK_STATUS_FILTERS = [
  { value: 'PROBATION', label: 'Thử việc' },
  { value: 'PERMANENT', label: 'Chính thức' },
  { value: 'UPCOMING_EXIT', label: 'Sắp nghỉ' },
  { value: 'ON_LEAVE', label: 'Tạm nghỉ' },
  { value: 'INACTIVE', label: 'Thôi việc' },
  { value: 'ABANDONED', label: 'Bỏ việc' },
] as const;
type WorkStatusFilter = (typeof WORK_STATUS_FILTERS)[number]['value'];

export default function KaryawanPage() {
  const router = useRouter();
  const [departmentId, setDepartmentId] = useState('');
  const [workStatuses, setWorkStatuses] = useState<WorkStatusFilter[]>([
    'PROBATION',
    'PERMANENT',
    'UPCOMING_EXIT',
    'ON_LEAVE',
  ]);
  const includesUpcomingExit = workStatuses.includes('UPCOMING_EXIT');
  const statusFilter =
    workStatuses.filter((status) => status !== 'UPCOMING_EXIT').join(',') || undefined;
  const [branchId, setBranchId] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const searchComposingRef = useRef(false);
  const [faceEmployee, setFaceEmployee] = useState<EmployeeListItem | null>(null);
  const [faceAppendMode, setFaceAppendMode] = useState(false);
  const [faceDeleteEmployee, setFaceDeleteEmployee] = useState<EmployeeListItem | null>(null);
  const [faceDeleteImgError, setFaceDeleteImgError] = useState(false);
  const { data: faceDeleteStatus } = useFaceStatus(
    faceDeleteEmployee?.id ?? '',
    Boolean(faceDeleteEmployee),
  );
  const purgeFace = usePurgeFace();
  const user = useAuthStore((state) => state.user);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const isAdminRole = Boolean(
    user?.isSuperAdmin || user?.roles.some((role) => ['admin', 'ADMIN'].includes(role)),
  );
  const canCreate = hasPermission('employee:create');
  const canUpdate = hasPermission('employee:manage:update');
  const canEnrollFace = hasPermission('attendance:face:enroll');
  const canReadPayroll = hasPermission('payroll:read');
  const canReadPayrollAll = getPayrollPermissionScope(user, 'payroll:read') === 'ALL';

  const { data: departments } = useDepartments();
  const { data: branches } = useEmployeeBranches();
  const { data: compensations } = useCompensations(undefined, canReadPayrollAll);
  const effectiveHourlyRateByEmployeeId = useMemo(() => {
    const map = new Map<string, { rate: number; effectiveFrom: string; createdAt: string }>();
    const today = vnTodayIso();
    for (const item of compensations ?? []) {
      const effectiveDay = item.effectiveFrom.slice(0, 10);
      if (effectiveDay > today) continue;
      const existing = map.get(item.employeeId);
      if (
        !existing ||
        effectiveDay > existing.effectiveFrom ||
        (effectiveDay === existing.effectiveFrom && item.createdAt > existing.createdAt)
      ) {
        map.set(item.employeeId, {
          rate: item.hourlyRate,
          effectiveFrom: effectiveDay,
          createdAt: item.createdAt,
        });
      }
    }
    return map;
  }, [compensations]);
  const { data, isLoading, isError } = useEmployees({
    pageSize: 100,
    departmentId: departmentId || undefined,
    workStatus: statusFilter,
    upcomingExit: includesUpcomingExit || undefined,
    branchId: branchId || undefined,
  });
  const filteredEmployees = useMemo(() => {
    const items = isError ? [] : (data?.items ?? []);
    const query = search.trim().toLocaleLowerCase('vi-VN');
    if (!query) return items;
    return items.filter((employee) =>
      [employee.fullName, employee.employeeNo, employee.email].some((value) =>
        value?.toLocaleLowerCase('vi-VN').includes(query),
      ),
    );
  }, [data?.items, isError, search]);

  const columns = useMemo<ColumnDef<EmployeeListItem>[]>(
    () => [
      {
        accessorKey: 'employeeNo',
        header: 'Mã nhân viên',
        size: 120,
      },
      {
        accessorKey: 'fullName',
        header: 'Họ và tên',
        size: 220,
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <span className="relative shrink-0">
              <Avatar className="size-8">
                {row.original.photoUrl ? (
                  <AvatarImage src={row.original.photoUrl} alt={row.original.fullName} />
                ) : null}
                <AvatarFallback className="text-xs">
                  {initials(row.original.fullName)}
                </AvatarFallback>
              </Avatar>
              {(() => {
                const marker = employeeDateMarker(row.original.joinDate, row.original.exitDate);
                return (
                  marker && (
                    <span
                      className={`absolute -right-1 -top-1 inline-flex size-4 items-center justify-center rounded-full text-[9px] font-bold ${marker.tone === 'rose' ? 'bg-rose-200 text-rose-800' : 'bg-amber-100 text-amber-900'}`}
                      title={marker.title}
                    >
                      {marker.value}
                    </span>
                  )
                );
              })()}
            </span>
            <div>
              <div className="font-medium">{row.original.fullName}</div>
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'department',
        header: 'Phòng ban',
        cell: ({ row }) => row.original.department?.name ?? '',
      },
      {
        accessorKey: 'position',
        header: 'Chức danh',
        cell: ({ row }) => row.original.position?.title ?? '',
      },
      {
        accessorKey: 'workStatus',
        header: 'Trạng thái',
        cell: ({ row }) => {
          const upcoming = daysUntilExit(row.original.exitDate) !== null;
          return (
            <StatusBadge
              status={upcoming ? 'UPCOMING_EXIT' : row.original.workStatus}
              label={
                upcoming
                  ? 'Sắp nghỉ'
                  : row.original.workStatus === 'INACTIVE'
                    ? 'Đã nghỉ'
                    : undefined
              }
            />
          );
        },
      },
      {
        accessorKey: 'joinDate',
        header: 'Ngày vào làm',
        cell: ({ row }) => formatDateOnly(row.original.joinDate),
      },
      {
        id: 'tenure',
        header: 'Thâm niên',
        accessorFn: (row) => formatTenure(row.joinDate, row.exitDate),
        cell: ({ row }) => (
          <span
            className={
              tenureDaysUnderOneMonth(row.original) !== null
                ? 'rounded-lg bg-amber-50 px-2 py-1 font-semibold text-amber-900'
                : ''
            }
          >
            {formatTenure(row.original.joinDate, row.original.exitDate)}
          </span>
        ),
      },
      {
        id: 'username',
        header: 'Tên đăng nhập',
        accessorFn: (row) => row.user?.username ?? null,
      },
      {
        accessorKey: 'email',
        header: 'Email',
      },
      {
        accessorKey: 'phone',
        header: 'Điện thoại',
      },
      {
        id: 'gender',
        header: 'Giới tính',
        accessorFn: (row) =>
          (
            ({ MALE: 'Nam', FEMALE: 'Nữ', OTHER: 'Khác', UNDISCLOSED: 'Không muốn nêu' }) as Record<
              string,
              string
            >
          )[row.gender ?? ''] ?? '',
      },
      {
        id: 'dateOfBirth',
        header: 'Ngày sinh',
        accessorFn: (row) => (row.dateOfBirth ? formatDateOnly(row.dateOfBirth) : ''),
      },
      {
        accessorKey: 'identityCode',
        header: 'CCCD / CMND',
      },
      {
        accessorKey: 'address',
        header: 'Địa chỉ',
      },
      {
        accessorKey: 'emergencyContactName',
        header: 'Người liên hệ khẩn cấp',
      },
      {
        accessorKey: 'emergencyContactPhone',
        header: 'SĐT liên hệ khẩn cấp',
      },
      {
        accessorKey: 'jobTitle',
        header: 'Chức danh',
      },
      {
        id: 'employmentType',
        header: 'Loại hình làm việc',
        accessorFn: (row) =>
          row.employmentType === 'FULL_TIME'
            ? 'Full Time'
            : row.employmentType === 'PART_TIME'
              ? 'Part Time'
              : '',
      },
      {
        id: 'primaryBranch',
        header: 'Chi nhánh chính',
        accessorFn: (row) => row.primaryBranch?.name ?? '',
      },
      {
        id: 'branchAssignments',
        header: 'Các chi nhánh',
        accessorFn: (row) =>
          row.branchAssignments?.map(({ branch }) => branch.name).join(', ') ?? '',
      },
      {
        id: 'workScheduleAssignments',
        header: 'Ca làm',
        accessorFn: (row) =>
          row.workScheduleAssignments
            ?.map(
              ({ workSchedule }) =>
                `${workSchedule.name} (${workSchedule.startTime}–${workSchedule.endTime})`,
            )
            .join(', ') ?? '',
      },
      {
        id: 'exitDate',
        header: 'Ngày nghỉ việc',
        accessorFn: (row) => (row.exitDate ? formatDateOnly(row.exitDate) : ''),
      },
      {
        id: 'accountEmail',
        header: 'Email tài khoản',
        accessorFn: (row) => row.user?.email ?? '',
      },
      {
        id: 'accountRoles',
        header: 'Vai trò tài khoản',
        accessorFn: (row) => row.user?.roles.map(({ role }) => role.name).join(', ') ?? '',
      },
      {
        id: 'accountStatus',
        header: 'Trạng thái tài khoản',
        accessorFn: (row) =>
          row.user ? (row.user.isActive ? 'Đang hoạt động' : 'Đã khóa') : 'Chưa có tài khoản',
      },
      {
        id: 'lastLoginAt',
        header: 'Đăng nhập gần nhất',
        accessorFn: (row) => formatDateTime(row.user?.lastLoginAt),
      },
      ...(canReadPayroll
        ? [
            ...(canReadPayrollAll
              ? [
                  {
                    id: 'hourlyRate',
                    header: 'Đơn giá giờ',
                    accessorFn: (row: EmployeeListItem) => {
                      const match = effectiveHourlyRateByEmployeeId.get(row.id);
                      return match ? formatVnd(match.rate) : '';
                    },
                    cell: ({ row }: { row: { original: EmployeeListItem } }) => {
                      const match = effectiveHourlyRateByEmployeeId.get(row.original.id);
                      return (
                        <div className="text-right tabular-nums">
                          {match ? formatVnd(match.rate) : ''}
                        </div>
                      );
                    },
                  },
                ]
              : []),
            {
              accessorKey: 'taxCode',
              header: 'Mã số thuế',
            },
            {
              id: 'basicSalary',
              header: 'Lương cơ bản (Giờ / Tháng)',
              accessorFn: (row: EmployeeListItem) =>
                row.basicSalary
                  ? `${formatCurrency(Number(row.basicSalary))} (${row.employmentType === 'PART_TIME' ? 'Giờ' : 'Tháng'})`
                  : '',
              cell: ({ row }: { row: { original: EmployeeListItem } }) => (
                <div className="text-right tabular-nums">
                  {row.original.basicSalary
                    ? `${formatCurrency(Number(row.original.basicSalary))} (${row.original.employmentType === 'PART_TIME' ? 'Giờ' : 'Tháng'})`
                    : ''}
                </div>
              ),
            },
            {
              id: 'spaBonusPercent',
              header: 'Thưởng Spa',
              accessorFn: (row: EmployeeListItem) =>
                row.spaBonusPercent ? `${row.spaBonusPercent}%` : '',
            },
            {
              accessorKey: 'salaryBankName',
              header: 'Ngân hàng',
            },
            {
              accessorKey: 'salaryBankAccount',
              header: 'Số tài khoản',
            },
          ]
        : []),
      ...(canEnrollFace
        ? [
            {
              id: 'actions',
              header: '',
              enableSorting: false,
              cell: ({ row }: { row: { original: EmployeeListItem } }) => (
                <div
                  className="flex justify-end gap-1"
                  onClick={(event) => event.stopPropagation()}
                >
                  {(() => {
                    const enrolled = (row.original._count?.faceProfiles ?? 0) > 0;
                    return (
                      <Button
                        variant="ghost"
                        size="icon"
                        className={
                          enrolled
                            ? 'text-sky-600 hover:bg-sky-50 hover:text-sky-700'
                            : 'text-slate-400 hover:text-slate-600'
                        }
                        disabled={purgeFace.isPending}
                        onClick={() => {
                          if (enrolled) {
                            setFaceDeleteImgError(false);
                            setFaceDeleteEmployee(row.original);
                          } else {
                            setFaceAppendMode(false);
                            setFaceEmployee(row.original);
                          }
                        }}
                        aria-label={enrolled ? 'Khuôn mặt chấm công' : 'Đăng ký khuôn mặt'}
                        title={enrolled ? 'Khuôn mặt chấm công' : 'Đăng ký khuôn mặt'}
                      >
                        <ScanFace />
                      </Button>
                    );
                  })()}
                </div>
              ),
            },
          ]
        : []),
    ],
    [canEnrollFace, canReadPayroll, canReadPayrollAll, effectiveHourlyRateByEmployeeId, purgeFace],
  );

  const renderFilterControls = () => (
    <>
      <Select
        value={departmentId}
        onChange={(event) => setDepartmentId(event.target.value)}
        className="w-full sm:w-auto"
      >
        <option value="">Tất cả phòng ban</option>
        {departments?.map((department) => (
          <option key={department.id} value={department.id}>
            {department.name}
          </option>
        ))}
      </Select>
      <DropdownMenuPrimitive.Root>
        <DropdownMenuPrimitive.Trigger asChild>
          <Button
            type="button"
            variant="secondary"
            className="h-9 w-full min-w-48 justify-between gap-3 px-3 font-normal sm:w-auto"
          >
            <span>
              {workStatuses.length ? `${workStatuses.length} được chọn` : 'Tất cả trạng thái'}
            </span>
            <ChevronDown className="size-4 opacity-70" />
          </Button>
        </DropdownMenuPrimitive.Trigger>
        <DropdownMenuPrimitive.Portal>
          <DropdownMenuPrimitive.Content
            align="start"
            sideOffset={6}
            className="z-[60] min-w-56 rounded-xl border border-border bg-card p-1.5 shadow-card-hover"
          >
            {WORK_STATUS_FILTERS.map(({ value, label }) => (
              <DropdownMenuPrimitive.CheckboxItem
                key={value}
                checked={workStatuses.includes(value)}
                onCheckedChange={(checked) =>
                  setWorkStatuses((current) =>
                    checked === true
                      ? current.includes(value)
                        ? current
                        : [...current, value]
                      : current.filter((status) => status !== value),
                  )
                }
                onSelect={(event) => event.preventDefault()}
                className="relative flex cursor-pointer select-none items-center gap-2 rounded-lg py-2 pl-8 pr-2.5 text-sm text-ink outline-none focus:bg-canvas data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
              >
                <DropdownMenuPrimitive.ItemIndicator className="absolute left-2 inline-flex items-center justify-center">
                  <Check className="size-4" />
                </DropdownMenuPrimitive.ItemIndicator>
                {label}
              </DropdownMenuPrimitive.CheckboxItem>
            ))}
            {workStatuses.length > 0 && (
              <>
                <DropdownMenuPrimitive.Separator className="my-1 h-px bg-border" />
                <DropdownMenuPrimitive.Item
                  onSelect={() => setWorkStatuses([])}
                  className="flex cursor-pointer select-none items-center rounded-lg px-2.5 py-2 text-sm text-ink-muted outline-none focus:bg-canvas focus:text-ink"
                >
                  Xóa lựa chọn
                </DropdownMenuPrimitive.Item>
              </>
            )}
          </DropdownMenuPrimitive.Content>
        </DropdownMenuPrimitive.Portal>
      </DropdownMenuPrimitive.Root>
      <Select
        value={branchId}
        onChange={(event) => setBranchId(event.target.value)}
        className="w-full sm:w-auto"
      >
        <option value="">Tất cả chi nhánh</option>
        {branches?.map((branch) => (
          <option key={branch.id} value={branch.id}>
            {branch.name}
          </option>
        ))}
      </Select>
    </>
  );

  const defaultWorkStatuses: WorkStatusFilter[] = [
    'PROBATION',
    'PERMANENT',
    'UPCOMING_EXIT',
    'ON_LEAVE',
  ];
  const isCustomWorkStatus =
    workStatuses.length !== defaultWorkStatuses.length ||
    defaultWorkStatuses.some((status) => !workStatuses.includes(status));
  const activeMobileFilterCount =
    (departmentId ? 1 : 0) + (branchId ? 1 : 0) + (isCustomWorkStatus ? 1 : 0);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 md:gap-6">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold tracking-tight text-ink">Nhân viên</h1>
          <p className="mt-0.5 whitespace-nowrap text-xs tabular-nums text-ink-muted sm:mt-1 sm:text-sm">
            {isError ? 0 : (data?.total ?? 0)} nhân viên
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <EmployeeExcelActions
            canImport={hasPermission('employee:create') || canUpdate}
            compactOnMobile
          />
          {canCreate && (
            <Button className="shrink-0 whitespace-nowrap" asChild>
              <Link href="/dashboard/nhan-vien/moi" aria-label="Thêm nhân viên">
                <Plus />
                <span>Thêm</span>
              </Link>
            </Button>
          )}
        </div>
      </div>

      {isError && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          Không thể tải danh sách nhân viên. Kiểm tra kết nối dữ liệu rồi thử tải lại.
        </div>
      )}

      {/* Mobile toolbar + card list (< md) */}
      <div className="space-y-3 md:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
            <Input
              value={searchInput}
              onCompositionStart={() => {
                searchComposingRef.current = true;
              }}
              onCompositionEnd={(event) => {
                searchComposingRef.current = false;
                const val = event.currentTarget.value;
                setSearchInput(val);
                setSearch(val);
              }}
              onChange={(event) => {
                const val = event.target.value;
                setSearchInput(val);
                if (!searchComposingRef.current) {
                  setSearch(val);
                }
              }}
              className="pl-9"
              placeholder="Tên, mã NV, email…"
              aria-label="Tìm nhân viên"
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="min-h-10 shrink-0 whitespace-nowrap bg-card"
            onClick={() => setFiltersOpen(true)}
          >
            <Filter className="size-4 shrink-0" />
            <span>Lọc</span>
            {activeMobileFilterCount > 0 ? (
              <span className="inline-flex size-5 items-center justify-center rounded-full bg-ink text-[11px] font-semibold tabular-nums text-white">
                {activeMobileFilterCount}
              </span>
            ) : null}
          </Button>
        </div>

        {isLoading && !isError ? (
          <div className="space-y-2.5">
            {Array.from({ length: 5 }).map((_, index) => (
              <Skeleton key={index} className="h-24 w-full rounded-card" />
            ))}
          </div>
        ) : filteredEmployees.length > 0 ? (
          <div className="space-y-2.5">
            {filteredEmployees.map((emp) => {
              const marker = employeeDateMarker(emp.joinDate, emp.exitDate);
              const upcoming = daysUntilExit(emp.exitDate) !== null;
              const enrolled = (emp._count?.faceProfiles ?? 0) > 0;
              const tenureText = formatTenure(emp.joinDate, emp.exitDate);
              const isNewTenure = tenureDaysUnderOneMonth(emp) !== null;
              const subtitle = [
                emp.position?.title ?? emp.jobTitle,
                emp.department?.name,
                emp.primaryBranch?.name,
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <div
                  key={emp.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => router.push(`/dashboard/nhan-vien/${emp.id}`)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      router.push(`/dashboard/nhan-vien/${emp.id}`);
                    }
                  }}
                  className="w-full cursor-pointer rounded-card border border-border bg-card p-3.5 text-left shadow-card transition-colors active:bg-canvas"
                >
                  <div className="flex min-w-0 items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="relative shrink-0">
                        <Avatar className="size-10">
                          {emp.photoUrl ? (
                            <AvatarImage src={emp.photoUrl} alt={emp.fullName} />
                          ) : null}
                          <AvatarFallback className="text-xs">
                            {initials(emp.fullName)}
                          </AvatarFallback>
                        </Avatar>
                        {marker ? (
                          <span
                            className={`absolute -right-1 -top-1 inline-flex size-4 items-center justify-center rounded-full text-[9px] font-bold ${marker.tone === 'rose' ? 'bg-rose-200 text-rose-800' : 'bg-amber-100 text-amber-900'}`}
                            title={marker.title}
                          >
                            {marker.value}
                          </span>
                        ) : null}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-ink">{emp.fullName}</p>
                        <p className="mt-0.5 truncate text-xs tabular-nums text-ink-muted">
                          {emp.employeeNo}
                          {subtitle ? ` · ${subtitle}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0">
                      <StatusBadge
                        status={upcoming ? 'UPCOMING_EXIT' : emp.workStatus}
                        label={
                          upcoming
                            ? 'Sắp nghỉ'
                            : emp.workStatus === 'INACTIVE'
                              ? 'Đã nghỉ'
                              : undefined
                        }
                      />
                    </div>
                  </div>

                  <div className="mt-2.5 flex min-w-0 items-center justify-between gap-2 border-t border-border/60 pt-2 text-xs text-ink-muted">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="whitespace-nowrap tabular-nums">
                        Vào {formatDateOnly(emp.joinDate)}
                      </span>
                      {tenureText ? (
                        <span
                          className={
                            isNewTenure
                              ? 'whitespace-nowrap rounded-md bg-amber-50 px-1.5 py-0.5 font-semibold tabular-nums text-amber-900'
                              : 'whitespace-nowrap tabular-nums'
                          }
                        >
                          · {tenureText}
                        </span>
                      ) : null}
                    </div>
                    {canEnrollFace ? (
                      <div onClick={(event) => event.stopPropagation()}>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className={
                            enrolled
                              ? 'size-8 shrink-0 text-sky-600 hover:bg-sky-50 hover:text-sky-700'
                              : 'size-8 shrink-0 text-slate-400 hover:text-slate-600'
                          }
                          disabled={purgeFace.isPending}
                          onClick={() => {
                            if (enrolled) {
                              setFaceDeleteImgError(false);
                              setFaceDeleteEmployee(emp);
                            } else {
                              setFaceAppendMode(false);
                              setFaceEmployee(emp);
                            }
                          }}
                          aria-label={enrolled ? 'Khuôn mặt chấm công' : 'Đăng ký khuôn mặt'}
                          title={enrolled ? 'Khuôn mặt chấm công' : 'Đăng ký khuôn mặt'}
                        >
                          <ScanFace className="size-4" />
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title={isError ? 'Không tải được dữ liệu' : 'Chưa có nhân viên'}
            className="border border-border bg-card"
          />
        )}
      </div>

      {/* Desktop table (>= md) */}
      <div className="hidden min-h-0 flex-1 flex-col md:flex">
        <DataTable
          tableId="employee-directory"
          fillAvailableHeight
          columns={columns}
          data={filteredEmployees}
          initialColumnVisibility={EMPLOYEE_HIDDEN_COLUMNS}
          loading={isLoading && !isError}
          searchable={false}
          toolbarContent={
            <>
              <div className="relative min-w-0 flex-1 sm:min-w-[260px] sm:max-w-md">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
                <Input
                  value={searchInput}
                  onCompositionStart={() => {
                    searchComposingRef.current = true;
                  }}
                  onCompositionEnd={(event) => {
                    searchComposingRef.current = false;
                    const val = event.currentTarget.value;
                    setSearchInput(val);
                    setSearch(val);
                  }}
                  onChange={(event) => {
                    const val = event.target.value;
                    setSearchInput(val);
                    if (!searchComposingRef.current) {
                      setSearch(val);
                    }
                  }}
                  className="pl-9"
                  placeholder="Tìm theo tên, mã NV, email…"
                  aria-label="Tìm nhân viên"
                />
              </div>
              <div className="flex items-center gap-3">{renderFilterControls()}</div>
            </>
          }
          emptyTitle={isError ? 'Không tải được dữ liệu' : 'Chưa có nhân viên'}
          onRowClick={(row) => router.push(`/dashboard/nhan-vien/${row.id}`)}
        />
      </div>

      {/* Mobile Filter Sheet (Opaque) */}
      <Dialog open={filtersOpen} onOpenChange={setFiltersOpen}>
        <DialogContent className="bottom-0 left-0 top-auto max-h-[85dvh] w-full max-w-none translate-x-0 translate-y-0 rounded-b-none rounded-t-2xl border-x-0 border-b-0 bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:left-1/2 sm:top-1/2 sm:w-[calc(100vw-2rem)] sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-card sm:border sm:p-5">
          <DialogTitle className="!text-lg">Bộ lọc</DialogTitle>
          <DialogDescription className="sr-only">Lọc danh sách nhân viên</DialogDescription>
          <div className="mt-4 space-y-3.5">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink-muted">Phòng ban</span>
              <Select
                value={departmentId}
                onChange={(event) => setDepartmentId(event.target.value)}
                className="w-full"
              >
                <option value="">Tất cả phòng ban</option>
                {departments?.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </Select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink-muted">Chi nhánh</span>
              <Select
                value={branchId}
                onChange={(event) => setBranchId(event.target.value)}
                className="w-full"
              >
                <option value="">Tất cả chi nhánh</option>
                {branches?.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            </label>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-ink-muted">Trạng thái làm việc</span>
              <div className="grid grid-cols-2 gap-2">
                {WORK_STATUS_FILTERS.map(({ value, label }) => {
                  const checked = workStatuses.includes(value);
                  return (
                    <label
                      key={value}
                      className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition-colors ${
                        checked
                          ? 'border-purple-400 bg-purple-50/70 text-ink'
                          : 'border-border bg-card text-ink-muted'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) =>
                          setWorkStatuses((current) =>
                            event.target.checked
                              ? current.includes(value)
                                ? current
                                : [...current, value]
                              : current.filter((status) => status !== value),
                          )
                        }
                        className="size-3.5 shrink-0 accent-ink"
                      />
                      <span className="truncate">{label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
              {activeMobileFilterCount > 0 ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setDepartmentId('');
                    setBranchId('');
                    setWorkStatuses([...defaultWorkStatuses]);
                  }}
                >
                  <RotateCcw className="size-3.5" /> Đặt lại
                </Button>
              ) : null}
              <Button type="button" size="sm" onClick={() => setFiltersOpen(false)}>
                Áp dụng
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!faceEmployee}
        onOpenChange={(open) => {
          if (!open) {
            setFaceEmployee(null);
            setFaceAppendMode(false);
          }
        }}
      >
        <DialogContent className="left-0 top-0 h-[100dvh] max-h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 overflow-hidden rounded-none border-0 p-0 md:left-1/2 md:top-1/2 md:h-[min(88dvh,48rem)] md:max-h-[88dvh] md:w-[min(92vw,60rem)] md:max-w-[60rem] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:border">
          <DialogTitle className="sr-only">Lấy dữ liệu khuôn mặt</DialogTitle>
          {faceEmployee && (
            <EnrollScanner
              key={`${faceEmployee.id}-${faceAppendMode ? 'append' : 'new'}`}
              employeeId={faceEmployee.id}
              append={faceAppendMode}
              onExit={() => {
                setFaceEmployee(null);
                setFaceAppendMode(false);
              }}
              onComplete={() => {
                setFaceEmployee(null);
                setFaceAppendMode(false);
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!faceDeleteEmployee}
        onOpenChange={(open) => {
          if (!open) {
            setFaceDeleteEmployee(null);
            setFaceDeleteImgError(false);
          }
        }}
      >
        <DialogContent className="max-w-md p-6">
          <DialogTitle>
            Khuôn mặt chấm công
            {faceDeleteEmployee?.fullName ? ` — ${faceDeleteEmployee.fullName}` : ''}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Ảnh mẫu khuôn mặt của {faceDeleteEmployee?.fullName ?? 'nhân viên'}
          </DialogDescription>
          {faceDeleteStatus?.sampleImageUrl && !faceDeleteImgError ? (
            <div className="mt-4 overflow-hidden rounded-xl border border-border bg-canvas">
              <img
                src={faceDeleteStatus.sampleImageUrl}
                alt={`Ảnh mẫu khuôn mặt của ${faceDeleteEmployee?.fullName ?? 'nhân viên'}`}
                onError={() => setFaceDeleteImgError(true)}
                className="mx-auto max-h-60 w-full object-contain"
              />
            </div>
          ) : (
            <div className="mt-4 flex h-32 items-center justify-center rounded-xl border border-border bg-canvas text-sm text-ink-muted">
              Đã đăng ký khuôn mặt
            </div>
          )}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" variant="secondary">
                Đóng
              </Button>
            </DialogClose>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                const target = faceDeleteEmployee;
                setFaceDeleteEmployee(null);
                setFaceDeleteImgError(false);
                if (target) {
                  setFaceAppendMode(true);
                  setFaceEmployee(target);
                }
              }}
            >
              Thêm mẫu (đeo kính)
            </Button>
            {(isAdminRole || user?.employeeId !== faceDeleteEmployee?.id) && (
              <Button
                variant="danger"
                disabled={purgeFace.isPending}
                onClick={() =>
                  faceDeleteEmployee &&
                  purgeFace.mutate(faceDeleteEmployee.id, {
                    onSuccess: () => setFaceDeleteEmployee(null),
                  })
                }
              >
                {purgeFace.isPending ? 'Đang xóa…' : 'Xóa'}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
