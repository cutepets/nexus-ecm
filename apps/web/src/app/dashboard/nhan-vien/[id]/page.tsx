'use client';

/* eslint-disable @next/next/no-img-element -- employee portraits use signed URLs. */

import { Suspense, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  Pencil,
  Trash2,
  Upload,
  FileText,
  ExternalLink,
  BriefcaseBusiness,
  ShieldCheck,
  Clock3,
  KeyRound,
  MoreHorizontal,
  ScanFace,
  PackagePlus,
  RotateCcw,
} from 'lucide-react';
import { StatusBadge } from '@/components/shared/status-badge';
import { EmptyState } from '@/components/shared/empty-state';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatCurrency, formatDate } from '@/lib/utils';
import { formatVnDate, vnTodayIso } from '@/lib/vn-time';
import { useAuthStore } from '@/stores/auth-store';
import {
  isIdentityCardDocument,
  useEmployee,
  useDeleteEmployee,
  useDeletionEligibility,
  useUploadDocument,
  useDeleteDocument,
  useResetEmployeePassword,
  useEmployeeAssets,
  useCreateEmployeeAsset,
  useUpdateEmployeeAsset,
  useReturnEmployeeAsset,
} from '@/features/employees/api';
import { useFaceStatus, usePurgeFace } from '@/features/attendance/api';

const EnrollScanner = dynamic(
  () => import('@/features/attendance/enroll-scanner').then((m) => m.EnrollScanner),
  { ssr: false },
);
import { EmploymentUpdateDialog } from '@/features/employees/employment-update-dialog';
import {
  formatUpcomingExitBadgeLabel,
  hasUpcomingExit,
} from '@/features/employees/employee-date-marker';
import { SelfProfileActions } from '@/features/users/self-profile-actions';
import { useMyProfile } from '@/features/users/self-profile';
import { EmployeeCompensationTab } from '@/features/payroll/employee-compensation-tab';
import {
  formatPayrollNumber,
  formatVnd,
  getPayrollPermissionScope,
  useCompensations,
  useEffectiveCompensation,
} from '@/features/payroll/api';
import { PAYSLIP_PERMISSIONS } from '@/features/payroll/payslips-api';
import { EmployeeRewardPenaltyTab } from '@/features/reward-penalty/employee-reward-penalty-tab';
import {
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  getPayrollAdjustmentScope,
} from '@/features/reward-penalty/helpers';

const DOC_TYPES = ['KTP', 'NPWP', 'CV', 'CONTRACT', 'OTHER'];
const DOC_TYPE_LABEL: Record<string, string> = {
  KTP: 'Giấy tờ tùy thân',
  NPWP: 'Mã số thuế',
  CV: 'Hồ sơ năng lực',
  CONTRACT: 'Hợp đồng',
  OTHER: 'Khác',
};

function historyTypeLabel(type: string) {
  return (
    (
      {
        INITIAL_HIRE: 'Bắt đầu làm việc',
        COMPENSATION: 'Điều chỉnh lương, thưởng',
        POSITION: 'Thay đổi chức vụ',
        BRANCH: 'Điều chuyển chi nhánh',
        SCHEDULE: 'Thay đổi ca làm nền',
        WORK_STATUS: 'Thay đổi trạng thái làm việc',
        SCHEDULED_TERMINATION: 'Lịch thôi việc',
        SCHEDULED_LEAVE: 'Lịch tạm nghỉ',
        RETURN_TO_WORK: 'Quay lại làm việc',
        EMPLOYMENT_TERMS: 'Thay đổi điều kiện làm việc',
      } as Record<string, string>
    )[type] ?? 'Thay đổi thông tin nhân sự'
  );
}

function historyFieldLabel(field: string) {
  return (
    (
      {
        basicSalary: 'Lương cơ bản',
        spaBonusPercent: 'Thưởng Spa',
        employmentType: 'Loại hình',
        jobTitle: 'Chức danh',
        positionId: 'Chức vụ',
        departmentId: 'Phòng ban',
        primaryBranchId: 'Chi nhánh chính',
        branchIds: 'Các chi nhánh',
        workScheduleIds: 'Ca làm nền',
        workStatus: 'Trạng thái làm việc',
        scheduledWorkStatus: 'Trạng thái dự kiến',
        exitDate: 'Ngày nghỉ dự kiến',
        officialDate: 'Ngày chuyển chính thức',
      } as Record<string, string>
    )[field] ?? field
  );
}

const WORK_STATUS_LABEL: Record<string, string> = {
  PROBATION: 'Thử việc',
  PERMANENT: 'Chính thức',
  ON_LEAVE: 'Tạm nghỉ',
  INACTIVE: 'Thôi việc',
  ABANDONED: 'Bỏ việc',
  CONTRACT: 'Hợp đồng',
  UPCOMING_EXIT: 'Sắp nghỉ',
};

const EMPLOYMENT_TYPE_LABEL: Record<string, string> = {
  FULL_TIME: 'Toàn thời gian',
  PART_TIME: 'Bán thời gian',
};

function workStatusLabel(status?: string | null) {
  if (!status) return null;
  return WORK_STATUS_LABEL[status.toUpperCase()] ?? status;
}

function employmentTypeLabel(type?: string | null) {
  if (!type) return null;
  return EMPLOYMENT_TYPE_LABEL[type.toUpperCase()] ?? type;
}

function historyDisplayValue(value: unknown) {
  if (value === 'Toàn thời gian') return 'Full Time';
  if (value === 'Bán thời gian') return 'Part Time';
  if (typeof value === 'string') {
    const upper = value.toUpperCase();
    if (WORK_STATUS_LABEL[upper]) return WORK_STATUS_LABEL[upper];
    if (EMPLOYMENT_TYPE_LABEL[upper]) return EMPLOYMENT_TYPE_LABEL[upper];
  }
  return String(value ?? '');
}

function initials(name: string) {
  return name
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
}

function formatLoginDateTime(value: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? '';
  return `${part('hour')}:${part('minute')}:${part('second')} ${part('day')}/${part('month')}/${part('year')}`;
}

type WorkTimelineTone = 'mint' | 'purple' | 'cyan' | 'neutral' | 'pink' | 'orange';

interface WorkTimelineRow {
  id: string;
  date: string;
  sortTs: number;
  sortOrder: number;
  kindLabel: string;
  badgeTone: WorkTimelineTone;
  summary: string;
  extraMeta?: string | null;
  documents?: { id: string; fileUrl: string; fileName: string }[];
  isLatestSalary?: boolean;
  actor: string;
}

const SALARY_CHANGE_FIELDS = new Set(['basicSalary', 'spaBonusPercent']);

function toTimelineTimestamp(value?: string | null): number {
  if (!value) return 0;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value.trim())
    ? `${value.trim()}T12:00:00+07:00`
    : value;
  const ms = new Date(normalized).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

export default function EmployeeDetailPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-card" />}>
      <EmployeeDetailPageContent />
    </Suspense>
  );
}

function EmployeeDetailPageContent() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const initialPayslipId = searchParams.get('payslipId')?.trim() || null;
  const { data, isLoading, isError, refetch } = useEmployee(id);
  const { data: selfProfile } = useMyProfile();
  const user = useAuthStore((state) => state.user);
  const isOwnProfile = Boolean(
    (selfProfile?.employee?.id && selfProfile.employee.id === id) ||
      (user?.employeeId && user.employeeId === id),
  );
  const resetPassword = useResetEmployeePassword(id, data?.user?.id ?? '');
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const isAdminRole = Boolean(
    user?.isSuperAdmin || user?.roles.some((role) => ['admin', 'ADMIN'].includes(role)),
  );
  const canManageFace = isAdminRole || hasPermission('attendance:face:enroll');
  const canEnrollOrAppendFace = canManageFace || isOwnProfile;
  const canPurgeFace = canManageFace && (!isOwnProfile || isAdminRole);
  const { data: faceStatus } = useFaceStatus(id, canEnrollOrAppendFace);
  const purgeFace = usePurgeFace();
  const canPermanentlyDelete =
    (user?.roles.includes('admin') || user?.roles.includes('ADMIN')) &&
    hasPermission('employee:delete');
  const { data: eligibility } = useDeletionEligibility(id, canPermanentlyDelete);
  const del = useDeleteEmployee();
  const canUpdate = hasPermission('employee:manage:update');
  const canUpdateEmployment = canUpdate || hasPermission('employee-history:update');
  const canResetPassword = hasPermission('user:reset-password');
  const payrollReadScope = getPayrollPermissionScope(user, 'payroll:read');
  const canReadPayroll =
    payrollReadScope === 'ALL' || (payrollReadScope === 'SELF' && isOwnProfile);
  const payslipReadScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.READ);
  const payslipUpdateScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.UPDATE);
  const canReadPayslips =
    payslipReadScope === 'ALL' ||
    payslipReadScope === 'BRANCH' ||
    (payslipReadScope === 'SELF' && isOwnProfile) ||
    payslipUpdateScope === 'ALL' ||
    payslipUpdateScope === 'BRANCH';
  const canShowSalaryTab = canReadPayroll || canReadPayslips || isOwnProfile;
  const rewardPenaltyReadScope = getPayrollAdjustmentScope(
    user,
    PAYROLL_ADJUSTMENT_PERMISSIONS.READ,
  );
  const canReadRewardPenalty =
    rewardPenaltyReadScope === 'ALL' ||
    rewardPenaltyReadScope === 'BRANCH' ||
    (rewardPenaltyReadScope === 'SELF' && isOwnProfile);
  const todayIso = useMemo(() => vnTodayIso(), []);
  const compensationsQuery = useCompensations(id, canReadPayroll);
  const effectiveCompensationQuery = useEffectiveCompensation(id, todayIso, canReadPayroll);
  const [employmentUpdateOpen, setEmploymentUpdateOpen] = useState(false);
  const [permanentDeleteOpen, setPermanentDeleteOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [resetActorPassword, setResetActorPassword] = useState('');
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [resetPasswordOpen, setResetPasswordOpen] = useState(false);
  const [deleteFaceOpen, setDeleteFaceOpen] = useState(false);
  const [appendFaceOpen, setAppendFaceOpen] = useState(false);
  const [enrollFaceAppendMode, setEnrollFaceAppendMode] = useState(false);
  const [portraitOpen, setPortraitOpen] = useState(false);
  const [portraitImgError, setPortraitImgError] = useState(false);
  const [faceSampleImgError, setFaceSampleImgError] = useState(false);
  const [fullImageUrl, setFullImageUrl] = useState<string | null>(null);
  useEffect(() => {
    setFaceSampleImgError(false);
  }, [faceStatus?.sampleImageUrl]);
  useEffect(() => {
    setPortraitImgError(false);
  }, [data?.photoUrl, selfProfile?.avatarUrl]);
  const [assetName, setAssetName] = useState('');
  const [assetCategory, setAssetCategory] = useState('');
  const [assetQuantity, setAssetQuantity] = useState('1');
  const [assetImageData, setAssetImageData] = useState('');
  const [assetNote, setAssetNote] = useState('');
  const [assetOpen, setAssetOpen] = useState(false);
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null);
  const { data: employeeAssets = [], isLoading: assetsLoading } = useEmployeeAssets(id);
  const createAsset = useCreateEmployeeAsset(id);
  const updateAsset = useUpdateEmployeeAsset(id);
  const returnAsset = useReturnEmployeeAsset(id);
  if (isLoading) {
    return <Skeleton className="h-96 w-full rounded-card" />;
  }

  if (isError || !data) {
    return (
      <section className="rounded-card border border-border bg-card p-6 shadow-card">
        <h1 className="text-xl font-semibold">Không tải được hồ sơ nhân viên</h1>
        <p className="mt-2 text-sm text-ink-muted">
          Máy chủ không trả được dữ liệu chi tiết. Kiểm tra kết nối API và migration cơ sở dữ liệu
          rồi thử lại.
        </p>
        <div className="mt-4 flex gap-2">
          <Button variant="secondary" onClick={() => router.push('/dashboard/nhan-vien')}>
            Quay lại danh sách
          </Button>
          <Button onClick={() => void refetch()}>Thử lại</Button>
        </div>
      </section>
    );
  }

  const onPermanentDelete = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    del.mutate({ id, currentPassword }, { onSuccess: () => router.push('/dashboard/nhan-vien') });
  };

  const employmentHistory = data.employmentHistory ?? [];
  const sortedCompensations = canReadPayroll
    ? [...(compensationsQuery.data ?? [])].sort(
        (a, b) =>
          b.effectiveFrom.localeCompare(a.effectiveFrom) || b.createdAt.localeCompare(a.createdAt),
      )
    : [];
  const latestCompensationId = canReadPayroll
    ? (effectiveCompensationQuery.data?.compensation?.id ?? sortedCompensations[0]?.id ?? null)
    : null;
  const legacySalaries = canReadPayroll
    ? (data.salaryHistory ?? []).filter(
        (salary) =>
          !employmentHistory.some(
            (change) =>
              change.effectiveDate.slice(0, 10) === salary.effectiveDate.slice(0, 10) &&
              change.changes.some((item) => item.field === 'basicSalary'),
          ),
      )
    : [];

  const workTimelineRows: WorkTimelineRow[] = [];

  for (const entry of employmentHistory) {
    const visibleChanges = canReadPayroll
      ? entry.changes
      : entry.changes.filter((item) => !SALARY_CHANGE_FIELDS.has(item.field));
    if (
      !canReadPayroll &&
      (entry.changeType === 'COMPENSATION' ||
        (entry.changes.length > 0 && visibleChanges.length === 0))
    ) {
      continue;
    }
    const changeSummary = visibleChanges
      .map(
        (change) =>
          `${historyFieldLabel(change.field)}: ${historyDisplayValue(change.before)} → ${historyDisplayValue(change.after)}`,
      )
      .join(' · ');
    workTimelineRows.push({
      id: `change-${entry.id}`,
      date: entry.effectiveDate,
      sortTs: toTimelineTimestamp(entry.effectiveDate),
      sortOrder: entry.changeType === 'INITIAL_HIRE' ? 1 : 3,
      kindLabel: historyTypeLabel(entry.changeType),
      badgeTone:
        entry.changeType === 'INITIAL_HIRE'
          ? 'cyan'
          : entry.changeType === 'COMPENSATION' || entry.changeType === 'RETURN_TO_WORK'
            ? 'mint'
            : entry.changeType === 'SCHEDULED_TERMINATION' || entry.changeType === 'SCHEDULED_LEAVE'
              ? 'orange'
              : entry.changeType === 'POSITION' || entry.changeType === 'BRANCH'
                ? 'purple'
                : 'neutral',
      summary: changeSummary || entry.reason || historyTypeLabel(entry.changeType),
      extraMeta:
        [
          entry.decisionNumber ? `QĐ ${entry.decisionNumber}` : null,
          changeSummary && entry.reason ? entry.reason : null,
        ]
          .filter(Boolean)
          .join(' · ') || null,
      documents: entry.documents,
      actor: entry.createdBy?.fullName ?? (entry.createdById ? 'Tài khoản đã xóa' : 'Hệ thống'),
    });
  }

  for (const entry of data.jobHistory ?? []) {
    const duplicated = employmentHistory.some(
      (change) =>
        change.effectiveDate.slice(0, 10) === entry.startDate.slice(0, 10) &&
        change.changes.some((item) =>
          ['positionId', 'departmentId', 'jobTitle'].includes(item.field),
        ),
    );
    if (duplicated) continue;
    workTimelineRows.push({
      id: `job-${entry.id}`,
      date: entry.startDate,
      sortTs: toTimelineTimestamp(entry.startDate),
      sortOrder: 3,
      kindLabel: 'Thay đổi chức vụ',
      badgeTone: 'purple',
      summary:
        [entry.position?.title, entry.department?.name].filter(Boolean).join(' · ') ||
        'Thay đổi chức vụ',
      extraMeta:
        [entry.endDate ? `Kết thúc ${formatVnDate(entry.endDate)}` : null, entry.note]
          .filter(Boolean)
          .join(' · ') || null,
      actor: '—',
    });
  }

  for (const comp of sortedCompensations) {
    const parts = [
      `${formatVnd(comp.hourlyRate)}/giờ`,
      `${formatPayrollNumber(comp.hoursPerWorkUnit)} giờ/công`,
      comp.seniorityAllowance > 0 ? `Thâm niên ${formatVnd(comp.seniorityAllowance)}` : null,
      comp.responsibilityAllowance > 0
        ? `Trách nhiệm ${formatVnd(comp.responsibilityAllowance)}`
        : null,
      comp.salesBonusRate > 0 ? `Thưởng DS ${formatPayrollNumber(comp.salesBonusRate)}%` : null,
      comp.spaBonusRate > 0 ? `Thưởng SPA ${formatPayrollNumber(comp.spaBonusRate)}%` : null,
      comp.socialInsuranceApplies ? `BHXH ${formatVnd(comp.socialInsuranceSalary)}` : null,
    ].filter(Boolean);
    workTimelineRows.push({
      id: `comp-${comp.id}`,
      date: comp.effectiveFrom,
      sortTs: toTimelineTimestamp(comp.effectiveFrom),
      sortOrder: 4,
      kindLabel: 'Mức lương',
      badgeTone: 'mint',
      summary: parts.join(' · '),
      extraMeta: comp.note?.trim() || null,
      isLatestSalary: comp.id === latestCompensationId,
      actor: '—',
    });
  }

  legacySalaries.forEach((entry, index) => {
    workTimelineRows.push({
      id: `salary-${entry.id}`,
      date: entry.effectiveDate,
      sortTs: toTimelineTimestamp(entry.effectiveDate),
      sortOrder: 4,
      kindLabel: 'Mức lương (cũ)',
      badgeTone: 'neutral',
      summary: formatCurrency(Number(entry.amount)),
      extraMeta: entry.reason?.trim() || null,
      isLatestSalary: !sortedCompensations.length && index === 0,
      actor: '—',
    });
  });

  if (data.joinDate && !employmentHistory.some((entry) => entry.changeType === 'INITIAL_HIRE')) {
    workTimelineRows.push({
      id: 'milestone-hire',
      date: data.joinDate,
      sortTs: toTimelineTimestamp(data.joinDate),
      sortOrder: 1,
      kindLabel: 'Vào làm',
      badgeTone: 'cyan',
      summary:
        [data.position?.title ?? data.jobTitle, data.department?.name, data.primaryBranch?.name]
          .filter(Boolean)
          .join(' · ') || 'Bắt đầu làm việc',
      actor: 'Hệ thống',
    });
  }

  const isProbation = data.workStatus?.toUpperCase() === 'PROBATION';
  const hasOfficialPromotionHistory = employmentHistory.some((entry) =>
    entry.changes.some((change) => {
      if (change.field === 'officialDate' && change.after) return true;
      if (entry.changeType !== 'INITIAL_HIRE' && change.field === 'workStatus') {
        const after = String(change.after ?? '')
          .trim()
          .toLowerCase();
        return after === 'permanent' || after === 'chính thức';
      }
      return false;
    }),
  );

  if (data.officialDate && !isProbation && !hasOfficialPromotionHistory) {
    workTimelineRows.push({
      id: 'milestone-official',
      date: data.officialDate,
      sortTs: toTimelineTimestamp(data.officialDate),
      sortOrder: 2,
      kindLabel: 'Chính thức',
      badgeTone: 'mint',
      summary: 'Chuyển chính thức',
      actor: 'Hệ thống',
    });
  }

  if (
    data.exitDate &&
    !employmentHistory.some(
      (entry) =>
        entry.effectiveDate.slice(0, 10) === data.exitDate?.slice(0, 10) &&
        (entry.changeType === 'SCHEDULED_TERMINATION' ||
          entry.changeType === 'SCHEDULED_LEAVE' ||
          entry.changes.some(
            (change) =>
              change.field === 'workStatus' &&
              ['INACTIVE', 'ABANDONED', 'THÔI VIỆC', 'BỎ VIỆC'].includes(
                String(change.after).toUpperCase(),
              ),
          )),
    )
  ) {
    workTimelineRows.push({
      id: 'milestone-exit',
      date: data.exitDate,
      sortTs: toTimelineTimestamp(data.exitDate),
      sortOrder: 5,
      kindLabel: 'Nghỉ việc',
      badgeTone: 'pink',
      summary: workStatusLabel(data.workStatus) ?? 'Nghỉ việc',
      actor: 'Hệ thống',
    });
  }

  const historyTimeline = workTimelineRows.sort(
    (left, right) => right.sortTs - left.sortTs || right.sortOrder - left.sortOrder,
  );
  const portraitUrl = isOwnProfile ? (selfProfile?.avatarUrl ?? data.photoUrl) : data.photoUrl;
  const idCardFront = data.documents.find((document) =>
    isIdentityCardDocument(document.fileName, 'front'),
  );
  const idCardBack = data.documents.find((document) =>
    isIdentityCardDocument(document.fileName, 'back'),
  );

  const defaultTab =
    requestedTab === 'salary' && canShowSalaryTab
      ? 'salary'
      : requestedTab === 'reward-penalty' && canReadRewardPenalty
        ? 'reward-penalty'
        : requestedTab === 'docs'
          ? 'docs'
          : requestedTab === 'assets'
            ? 'assets'
            : 'jobs';

  const hasMobileSecondaryActions = Boolean(
    (!isOwnProfile && canResetPassword && data.user) ||
      (canEnrollOrAppendFace && faceStatus) ||
      canUpdateEmployment ||
      canPermanentlyDelete,
  );

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h1 className="truncate text-2xl font-bold tracking-tight text-ink">Hồ sơ nhân viên</h1>

        {/* Mobile actions (< md): max 1 primary + 1 Thao tác dropdown */}
        <div className="flex shrink-0 items-center gap-1.5 md:hidden">
          {isOwnProfile ? (
            <SelfProfileActions />
          ) : canUpdate ? (
            <Button asChild size="sm" className="min-h-9 shrink-0 whitespace-nowrap">
              <Link href={`/dashboard/nhan-vien/${id}/sua`}>
                <Pencil className="size-3.5" /> Sửa
              </Link>
            </Button>
          ) : null}

          {hasMobileSecondaryActions ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="min-h-9 shrink-0 whitespace-nowrap bg-card"
                  aria-label="Thao tác hồ sơ"
                >
                  <MoreHorizontal className="size-4" /> Thao tác
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52 bg-card">
                {canUpdateEmployment ? (
                  <DropdownMenuItem onSelect={() => setEmploymentUpdateOpen(true)}>
                    <Clock3 className="size-4" /> Cập nhật quá trình
                  </DropdownMenuItem>
                ) : null}
                {canEnrollOrAppendFace && faceStatus ? (
                  <DropdownMenuItem
                    onSelect={() => {
                      if (faceStatus.enrolled) {
                        setDeleteFaceOpen(true);
                      } else {
                        setEnrollFaceAppendMode(false);
                        setAppendFaceOpen(true);
                      }
                    }}
                  >
                    <ScanFace className="size-4" />
                    {faceStatus.enrolled ? 'Khuôn mặt chấm công' : 'Đăng ký khuôn mặt'}
                  </DropdownMenuItem>
                ) : null}
                {!isOwnProfile && canResetPassword && data.user ? (
                  <DropdownMenuItem onSelect={() => setResetPasswordOpen(true)}>
                    <KeyRound className="size-4" /> Đặt lại mật khẩu
                  </DropdownMenuItem>
                ) : null}
                {canPermanentlyDelete ? (
                  <DropdownMenuItem
                    disabled={del.isPending}
                    className="text-rose-700 focus:text-rose-800"
                    onSelect={() => setPermanentDeleteOpen(true)}
                  >
                    <Trash2 className="size-4" /> Xóa nhân viên
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>

        {/* Desktop actions (>= md) */}
        <div className="hidden shrink-0 items-center gap-2 md:flex">
          {isOwnProfile ? (
            <SelfProfileActions />
          ) : (
            canUpdate && (
              <Button asChild variant="secondary">
                <Link href={`/dashboard/nhan-vien/${id}/sua`}>
                  <Pencil />
                </Link>
              </Button>
            )
          )}
          {!isOwnProfile && canResetPassword && data.user && (
            <Button
              variant="secondary"
              aria-label="Đặt lại mật khẩu"
              title="Đặt lại mật khẩu"
              onClick={() => setResetPasswordOpen(true)}
            >
              <KeyRound />
            </Button>
          )}
          {canEnrollOrAppendFace && faceStatus && (
            <Button
              variant="secondary"
              aria-label="Khuôn mặt chấm công"
              title={faceStatus.enrolled ? 'Khuôn mặt chấm công' : 'Đăng ký khuôn mặt'}
              className={
                faceStatus.enrolled
                  ? 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 hover:text-sky-800'
                  : 'text-ink-muted'
              }
              onClick={() => {
                if (faceStatus.enrolled) {
                  setDeleteFaceOpen(true);
                } else {
                  setEnrollFaceAppendMode(false);
                  setAppendFaceOpen(true);
                }
              }}
            >
              <ScanFace />
            </Button>
          )}
          {canUpdateEmployment && (
            <Button
              aria-label="Cập nhật quá trình làm việc"
              title="Cập nhật quá trình làm việc"
              onClick={() => setEmploymentUpdateOpen(true)}
            >
              <Clock3 />
            </Button>
          )}
          {canPermanentlyDelete && (
            <Button
              variant="danger"
              onClick={() => setPermanentDeleteOpen(true)}
              disabled={del.isPending}
            >
              <Trash2 />
            </Button>
          )}
        </div>
      </div>

      <section className="md:overflow-hidden md:rounded-card md:border md:border-border md:bg-card md:shadow-card">
        <div className="grid gap-4 md:gap-6 md:p-6 lg:grid-cols-[280px_minmax(0,1fr)] lg:p-8">
          <aside className="rounded-card border border-border bg-card p-4 shadow-card md:bg-canvas/40 md:p-5 md:shadow-none">
            <h2 className="flex items-center gap-2 font-semibold">
              <ContactIcon />
              Thông tin nhân viên
            </h2>
            <button
              type="button"
              disabled={!portraitUrl || portraitImgError}
              onClick={() => setPortraitOpen(true)}
              aria-label={`Xem ảnh chân dung của ${data.fullName}`}
              className="mx-auto mt-5 block h-40 w-32 overflow-hidden rounded-3xl border border-border bg-card shadow-card outline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700 disabled:cursor-default"
            >
              {portraitUrl && !portraitImgError ? (
                <img
                  src={portraitUrl}
                  alt={data.fullName}
                  onError={() => setPortraitImgError(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="flex h-full items-center justify-center text-2xl font-semibold text-purple-700">
                  {initials(data.fullName)}
                </span>
              )}
            </button>
            <div className="mt-4 text-center">
              <h3 className="text-lg font-semibold">{data.fullName}</h3>
              <div className="mt-2 flex flex-wrap justify-center gap-2">
                <StatusBadge
                  status={data.workStatus}
                  label={data.workStatus === 'INACTIVE' ? 'Thôi việc' : undefined}
                />
                {data.user && (
                  <StatusBadge
                    status={data.user.isActive ? 'ACTIVE' : 'INACTIVE'}
                    label={data.user.isActive ? 'Đang hoạt động' : 'Đã khóa'}
                  />
                )}
                {hasUpcomingExit(data.workStatus, data.exitDate) && data.exitDate && (
                  <StatusBadge
                    status="UPCOMING_EXIT"
                    label={formatUpcomingExitBadgeLabel(data.exitDate)}
                  />
                )}
                {data.user?.roles.map(({ role }) => (
                  <StatusBadge key={role.id} status={role.name} />
                ))}
              </div>
            </div>
            <div className="mt-4 rounded-xl border border-border bg-card px-3">
              <ProfileField label="Mã nhân viên" value={data.employeeNo} />
              {data.user ? (
                <div className="border-t border-border">
                  <ProfileField label="Tên đăng nhập" value={data.user.username} />
                  <ProfileField
                    label="Đăng nhập gần nhất"
                    value={
                      data.user.lastLoginAt
                        ? formatLoginDateTime(data.user.lastLoginAt)
                        : 'Chưa từng'
                    }
                  />
                </div>
              ) : (
                <p className="border-t border-border py-3 text-sm text-ink-muted">
                  Chưa liên kết tài khoản đăng nhập.
                </p>
              )}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              {[
                { label: 'Mặt trước', document: idCardFront },
                { label: 'Mặt sau', document: idCardBack },
              ].map(({ label, document }) => (
                <button
                  key={label}
                  type="button"
                  disabled={!document}
                  onClick={() => document && setFullImageUrl(document.fileUrl)}
                  className="overflow-hidden rounded-xl border border-border bg-card text-left disabled:cursor-default"
                >
                  <div className="aspect-[85.6/53.98] w-full overflow-hidden bg-canvas">
                    {document ? (
                      <img
                        src={document.fileUrl}
                        alt={label}
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-xs text-ink-muted">
                        Chưa có ảnh
                      </div>
                    )}
                  </div>
                  <span className="block px-2 py-1.5 text-center text-xs text-ink-muted">
                    {label}
                  </span>
                </button>
              ))}
            </div>
          </aside>
          <div className="space-y-5">
            <ProfileCard icon={<ContactIcon />} title="Thông tin liên hệ & cá nhân">
              <div className="grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
                <ProfileField label="Điện thoại" value={data.phone} />
                <ProfileField label="Email" value={data.email} />
                <ProfileField
                  label="Ngày sinh"
                  value={data.dateOfBirth ? formatDate(data.dateOfBirth) : null}
                />
                <ProfileField
                  label="Giới tính"
                  value={
                    data.gender === 'MALE'
                      ? 'Nam'
                      : data.gender === 'FEMALE'
                        ? 'Nữ'
                        : data.gender === 'OTHER'
                          ? 'Khác'
                          : data.gender === 'UNDISCLOSED'
                            ? 'Không muốn nêu'
                            : null
                  }
                />
                <ProfileField label="CCCD / CMND" value={data.identityCode} />
                <ProfileField label="Địa chỉ" value={data.address} />
                <ProfileField label="Người liên hệ khẩn cấp" value={data.emergencyContactName} />
                <ProfileField label="SĐT khẩn cấp" value={data.emergencyContactPhone} />
              </div>
            </ProfileCard>
            <div className="grid gap-5 xl:grid-cols-2">
              <ProfileCard
                icon={<BriefcaseBusiness className="size-5" />}
                title="Công việc & phân công"
              >
                <div className="grid gap-x-4 sm:grid-cols-2">
                  <ProfileField
                    label="Loại hình"
                    value={employmentTypeLabel(data.employmentType)}
                  />
                  <ProfileField label="Phòng ban" value={data.department?.name} />
                  <ProfileField label="Chức danh" value={data.position?.title ?? data.jobTitle} />
                  <ProfileField label="Chi nhánh chính" value={data.primaryBranch?.name} />
                  <ProfileField
                    label="Các chi nhánh"
                    value={data.branchAssignments?.map(({ branch }) => branch.name).join(', ')}
                  />
                  <ProfileField
                    label="Ca làm"
                    value={data.workScheduleAssignments
                      ?.map(
                        ({ workSchedule }) =>
                          `${workSchedule.name} (${workSchedule.startTime}–${workSchedule.endTime})`,
                      )
                      .join(', ')}
                  />
                </div>
              </ProfileCard>
              <ProfileCard icon={<Clock3 className="size-5" />} title="Thời gian làm việc">
                <div className="grid gap-x-4 sm:grid-cols-2">
                  <ProfileField label="Ngày vào làm" value={formatDate(data.joinDate)} />
                  <ProfileField
                    label="Thâm niên"
                    value={tenure(
                      data.joinDate,
                      data.exitDate,
                      effectiveCompensationQuery.data?.compensation?.paidMonths,
                    )}
                  />
                  <ProfileField
                    label="Ngày chuyển chính thức"
                    value={formatVnDate(
                      data.officialDate ??
                        computeAutoOfficialDateIso(data.joinDate, data.probationDays ?? 0),
                    )}
                  />
                  <ProfileField label="Trạng thái" value={workStatusLabel(data.workStatus)} />
                  <ProfileField
                    label="Ngày nghỉ việc"
                    value={data.exitDate ? formatDate(data.exitDate) : null}
                  />
                </div>
              </ProfileCard>
            </div>
          </div>
        </div>
        <div className="mt-4 md:mt-0 md:border-t md:border-border md:px-8">
          <Tabs key={defaultTab} defaultValue={defaultTab}>
            <TabsList className="flex h-auto w-full flex-nowrap justify-start overflow-x-auto border-b border-border bg-transparent p-0 md:inline-flex md:w-auto md:flex-wrap md:border-b-0">
              <TabsTrigger
                value="jobs"
                className="shrink-0 whitespace-nowrap rounded-none border-b-2 border-transparent px-3.5 py-3 text-sm data-[state=active]:border-purple-700 data-[state=active]:bg-transparent md:px-4 md:py-4"
              >
                Quá trình làm việc
              </TabsTrigger>
              {canShowSalaryTab && (
                <TabsTrigger
                  value="salary"
                  className="shrink-0 whitespace-nowrap rounded-none border-b-2 border-transparent px-3.5 py-3 text-sm data-[state=active]:border-purple-700 data-[state=active]:bg-transparent md:px-4 md:py-4"
                >
                  Lương
                </TabsTrigger>
              )}
              {canReadRewardPenalty && (
                <TabsTrigger
                  value="reward-penalty"
                  className="shrink-0 whitespace-nowrap rounded-none border-b-2 border-transparent px-3.5 py-3 text-sm data-[state=active]:border-purple-700 data-[state=active]:bg-transparent md:px-4 md:py-4"
                >
                  Thưởng phạt
                </TabsTrigger>
              )}
              <TabsTrigger
                value="docs"
                className="shrink-0 whitespace-nowrap rounded-none border-b-2 border-transparent px-3.5 py-3 text-sm data-[state=active]:border-purple-700 data-[state=active]:bg-transparent md:px-4 md:py-4"
              >
                Tài liệu
              </TabsTrigger>
              <TabsTrigger
                value="assets"
                className="shrink-0 whitespace-nowrap rounded-none border-b-2 border-transparent px-3.5 py-3 text-sm data-[state=active]:border-purple-700 data-[state=active]:bg-transparent md:px-4 md:py-4"
              >
                Tài sản
              </TabsTrigger>
            </TabsList>

            <TabsContent value="jobs" className="pb-6 pt-4 md:pt-6">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">Quá trình làm việc</h3>
                {historyTimeline.length ? (
                  <span className="whitespace-nowrap text-xs tabular-nums text-ink-muted">
                    {historyTimeline.length} mốc
                  </span>
                ) : null}
              </div>
              {canReadPayroll && compensationsQuery.isLoading ? (
                <Skeleton className="mb-4 h-32 w-full rounded-card" />
              ) : historyTimeline.length ? (
                <>
                  {/* Mobile timeline cards (< md) */}
                  <div className="space-y-2.5 md:hidden">
                    {historyTimeline.map((row) => (
                      <div
                        key={row.id}
                        className="rounded-card border border-border bg-card p-3.5 shadow-card"
                      >
                        <div className="flex min-w-0 items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <Badge tone={row.badgeTone}>{row.kindLabel}</Badge>
                            {row.isLatestSalary ? <Badge tone="mint">Mới nhất</Badge> : null}
                          </div>
                          <span className="shrink-0 whitespace-nowrap text-xs font-medium tabular-nums text-ink-muted">
                            {formatVnDate(row.date)}
                          </span>
                        </div>
                        <p className="mt-2 break-words text-sm text-ink">{row.summary}</p>
                        {row.extraMeta ? (
                          <p className="mt-1 break-words text-xs text-ink-muted">{row.extraMeta}</p>
                        ) : null}
                        {row.documents && row.documents.length > 0 ? (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {row.documents.map((document) => (
                              <a
                                key={document.id}
                                href={document.fileUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex max-w-full items-center gap-1 rounded-lg bg-canvas px-2.5 py-1 text-xs text-purple-700 hover:underline"
                              >
                                <FileText size={13} className="shrink-0" />
                                <span className="truncate">{document.fileName}</span>
                                <ExternalLink size={11} className="shrink-0" />
                              </a>
                            ))}
                          </div>
                        ) : null}
                        <p className="mt-2 border-t border-border/60 pt-1.5 text-[11px] text-ink-subtle">
                          {row.actor}
                        </p>
                      </div>
                    ))}
                  </div>

                  {/* Desktop table (>= md) */}
                  <div className="hidden overflow-x-auto rounded-card border border-border bg-card shadow-card md:block">
                    <table className="w-full min-w-[680px] border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-border bg-canvas/50 text-left text-xs font-medium text-ink-subtle">
                          <th className="px-3 py-3">Ngày</th>
                          <th className="px-3 py-3">Loại</th>
                          <th className="px-3 py-3">Nội dung</th>
                          <th className="px-3 py-3">Người thực hiện</th>
                        </tr>
                      </thead>
                      <tbody>
                        {historyTimeline.map((row) => (
                          <tr
                            key={row.id}
                            className="border-b border-border align-top last:border-0 hover:bg-canvas/40"
                          >
                            <td className="whitespace-nowrap px-3 py-3 font-medium tabular-nums text-ink">
                              {formatVnDate(row.date)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge tone={row.badgeTone}>{row.kindLabel}</Badge>
                                {row.isLatestSalary ? <Badge tone="mint">Mới nhất</Badge> : null}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-ink">
                              <div>{row.summary}</div>
                              {row.extraMeta ? (
                                <div className="mt-1 text-xs text-ink-muted">{row.extraMeta}</div>
                              ) : null}
                              {row.documents && row.documents.length > 0 ? (
                                <div className="mt-2 flex flex-wrap gap-2">
                                  {row.documents.map((document) => (
                                    <a
                                      key={document.id}
                                      href={document.fileUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1 rounded-lg bg-canvas px-2.5 py-1 text-xs text-purple-700 hover:underline"
                                    >
                                      <FileText size={13} />
                                      {document.fileName}
                                      <ExternalLink size={11} />
                                    </a>
                                  ))}
                                </div>
                              ) : null}
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-ink-muted">
                              {row.actor}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <p className="text-sm text-ink-muted">Chưa có mốc quá trình làm việc.</p>
              )}
            </TabsContent>

            {canShowSalaryTab && (
              <TabsContent value="salary" className="pb-6 pt-6">
                <EmployeeCompensationTab
                  employee={{
                    id: data.id,
                    employeeNo: data.employeeNo,
                    fullName: data.fullName,
                    employmentType: data.employmentType,
                    fixedShiftHours: computeScheduleHoursClient(
                      data.workScheduleAssignments?.[0]?.workSchedule,
                    ),
                    joinDate: data.joinDate,
                    branchName: data.primaryBranch?.name ?? null,
                    departmentName: data.department?.name ?? null,
                    positionTitle: data.position?.title ?? data.jobTitle ?? null,
                  }}
                  bankDetails={{
                    bankName: data.salaryBankName,
                    bankAccount: data.salaryBankAccount,
                    taxCode: canReadPayroll ? data.taxCode : null,
                  }}
                  initialPayslipId={initialPayslipId}
                />
              </TabsContent>
            )}

            {canReadRewardPenalty && (
              <TabsContent value="reward-penalty" className="pb-6 pt-6">
                <EmployeeRewardPenaltyTab employeeId={data.id} isOwnProfile={isOwnProfile} />
              </TabsContent>
            )}

            <TabsContent value="docs" className="pb-6 pt-6">
              <DocsTab
                employeeId={id}
                documents={data.documents}
                onPreviewImage={setFullImageUrl}
              />
            </TabsContent>

            <TabsContent value="assets" className="space-y-5 pb-6 pt-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-semibold">Tài sản đã cấp</h3>
                {canUpdate && (
                  <Button
                    onClick={() => {
                      setEditingAssetId(null);
                      setAssetName('');
                      setAssetCategory('');
                      setAssetQuantity('1');
                      setAssetImageData('');
                      setAssetNote('');
                      setAssetOpen(true);
                    }}
                  >
                    <PackagePlus size={16} className="mr-2" />
                    Thêm
                  </Button>
                )}
              </div>
              {assetsLoading ? (
                <Skeleton className="h-28 w-full" />
              ) : employeeAssets.length ? (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {employeeAssets.map((asset) => (
                    <article
                      key={asset.id}
                      className="flex min-w-0 items-center gap-3 rounded-card border border-border bg-card p-3"
                    >
                      {asset.imageUrl ? (
                        <img
                          src={asset.imageUrl}
                          alt={asset.name}
                          className="size-20 shrink-0 rounded-lg object-cover"
                        />
                      ) : (
                        <div className="flex size-20 shrink-0 items-center justify-center rounded-lg bg-canvas text-ink-muted">
                          <PackagePlus size={24} />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex min-w-0 items-center justify-between gap-2">
                          <p className="truncate font-medium" title={asset.name}>
                            {asset.name}
                          </p>
                          {canUpdate && (
                            <div className="flex shrink-0 items-center gap-1">
                              <Button
                                type="button"
                                size="sm"
                                className="size-7 p-0"
                                variant="secondary"
                                aria-label={`Sửa ${asset.name}`}
                                title="Sửa tài sản"
                                onClick={() => {
                                  setEditingAssetId(asset.id);
                                  setAssetName(asset.name);
                                  setAssetCategory(asset.category ?? '');
                                  setAssetQuantity(String(asset.quantity));
                                  setAssetImageData('');
                                  setAssetNote(asset.note ?? asset.condition ?? '');
                                  setAssetOpen(true);
                                }}
                              >
                                <Pencil size={14} />
                              </Button>
                              {!asset.returnedAt && (
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-7 px-2 text-xs"
                                  variant="secondary"
                                  disabled={returnAsset.isPending}
                                  onClick={() => returnAsset.mutate(asset.id)}
                                >
                                  <RotateCcw size={13} className="mr-1" />
                                  Trả
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                        <p
                          className="truncate text-xs text-ink-muted"
                          title={`${asset.category || 'Tài sản'} · SL ${asset.quantity} · ${asset.condition || asset.note || 'Chưa ghi chú'}`}
                        >
                          {asset.category || 'Tài sản'} · SL {asset.quantity} ·{' '}
                          {asset.condition || asset.note || 'Chưa ghi chú'}
                        </p>
                        <p className="truncate text-xs text-ink-muted">
                          Cấp {formatDate(asset.issuedAt)}
                          {asset.returnedAt
                            ? ` · Trả ${formatDate(asset.returnedAt)}`
                            : ' · Chưa trả'}
                        </p>
                        <p
                          className="truncate text-xs text-ink-muted"
                          title={`Người cấp: ${asset.issuedByUser?.fullName ?? ''} · Người nhận trả: ${asset.returnedByUser?.fullName ?? ''}`}
                        >
                          Người cấp: {asset.issuedByUser?.fullName ?? ''} · Người nhận trả:{' '}
                          {asset.returnedByUser?.fullName ?? ''}
                        </p>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <EmptyState title="Chưa có tài sản" />
              )}
              <Dialog open={assetOpen} onOpenChange={setAssetOpen}>
                <DialogContent className="p-6 sm:max-w-xl">
                  <DialogTitle>{editingAssetId ? 'Sửa tài sản' : 'Thêm tài sản'}</DialogTitle>
                  <form
                    className="mt-5 space-y-4"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (!assetName.trim()) return;
                      const payload = {
                        name: assetName.trim(),
                        category: assetCategory || undefined,
                        quantity: Math.max(1, Number(assetQuantity) || 1),
                        imageData: assetImageData || undefined,
                        note: assetNote || undefined,
                      };
                      const onSuccess = () => {
                        setEditingAssetId(null);
                        setAssetName('');
                        setAssetCategory('');
                        setAssetQuantity('1');
                        setAssetImageData('');
                        setAssetNote('');
                        setAssetOpen(false);
                      };
                      if (editingAssetId)
                        updateAsset.mutate({ assetId: editingAssetId, payload }, { onSuccess });
                      else createAsset.mutate(payload, { onSuccess });
                    }}
                  >
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="asset-name">Tên đồ *</Label>
                        <Input
                          id="asset-name"
                          value={assetName}
                          onChange={(e) => setAssetName(e.target.value)}
                          placeholder="Áo đồng phục"
                          required
                        />
                      </div>
                      <div>
                        <Label htmlFor="asset-category">Loại</Label>
                        <Input
                          id="asset-category"
                          value={assetCategory}
                          onChange={(e) => setAssetCategory(e.target.value)}
                          placeholder="Thiết bị, áo, khóa..."
                        />
                      </div>
                      <div>
                        <Label htmlFor="asset-quantity">Số lượng</Label>
                        <Input
                          id="asset-quantity"
                          type="number"
                          min="1"
                          value={assetQuantity}
                          onChange={(e) => setAssetQuantity(e.target.value)}
                        />
                      </div>
                      <div>
                        <Label htmlFor="asset-image">Ảnh</Label>
                        <Input
                          id="asset-image"
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const reader = new FileReader();
                            reader.onload = () => {
                              if (typeof reader.result !== 'string') return;
                              const image = new Image();
                              image.onload = () => {
                                const scale = Math.min(
                                  1,
                                  1600 / Math.max(image.width, image.height),
                                );
                                const canvas = document.createElement('canvas');
                                canvas.width = Math.max(1, Math.round(image.width * scale));
                                canvas.height = Math.max(1, Math.round(image.height * scale));
                                canvas
                                  .getContext('2d')
                                  ?.drawImage(image, 0, 0, canvas.width, canvas.height);
                                setAssetImageData(canvas.toDataURL('image/jpeg', 0.82));
                              };
                              image.src = reader.result;
                            };
                            reader.readAsDataURL(file);
                          }}
                        />
                        {assetImageData && (
                          <p className="mt-1 text-xs text-emerald-700">Đã chọn ảnh.</p>
                        )}
                      </div>
                      <div className="sm:col-span-2">
                        <Label htmlFor="asset-note">Ghi chú / tình trạng</Label>
                        <Input
                          id="asset-note"
                          value={assetNote}
                          onChange={(e) => setAssetNote(e.target.value)}
                          placeholder="Tình trạng khi cấp"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <DialogClose asChild>
                        <Button type="button" variant="secondary">
                          Hủy
                        </Button>
                      </DialogClose>
                      <Button
                        type="submit"
                        disabled={
                          createAsset.isPending || updateAsset.isPending || !assetName.trim()
                        }
                      >
                        {createAsset.isPending || updateAsset.isPending
                          ? 'Đang lưu…'
                          : editingAssetId
                            ? 'Lưu thay đổi'
                            : 'Thêm'}
                      </Button>
                    </div>
                  </form>
                </DialogContent>
              </Dialog>
            </TabsContent>
          </Tabs>
        </div>
      </section>

      <Dialog open={deleteFaceOpen} onOpenChange={setDeleteFaceOpen}>
        <DialogContent className="max-w-md p-6">
          <DialogTitle>Khuôn mặt chấm công</DialogTitle>
          <DialogDescription className="sr-only">
            Ảnh mẫu khuôn mặt của {data.fullName}
          </DialogDescription>
          {faceStatus?.sampleImageUrl && !faceSampleImgError ? (
            <div className="mt-4 overflow-hidden rounded-xl border border-border bg-canvas">
              <img
                src={faceStatus.sampleImageUrl}
                alt={`Ảnh mẫu khuôn mặt của ${data.fullName}`}
                onError={() => setFaceSampleImgError(true)}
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
            {canEnrollOrAppendFace && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setDeleteFaceOpen(false);
                  setEnrollFaceAppendMode(true);
                  setAppendFaceOpen(true);
                }}
              >
                Thêm mẫu (đeo kính)
              </Button>
            )}
            {canPurgeFace && (
              <Button
                variant="danger"
                disabled={purgeFace.isPending}
                onClick={() => purgeFace.mutate(id, { onSuccess: () => setDeleteFaceOpen(false) })}
              >
                {purgeFace.isPending ? 'Đang xóa…' : 'Xóa'}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={appendFaceOpen} onOpenChange={setAppendFaceOpen}>
        <DialogContent className="left-0 top-0 h-[100dvh] max-h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 overflow-hidden rounded-none border-0 p-0 md:left-1/2 md:top-1/2 md:h-[min(88dvh,48rem)] md:max-h-[88dvh] md:w-[min(92vw,60rem)] md:max-w-[60rem] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:border">
          <DialogTitle className="sr-only">Khuôn mặt chấm công</DialogTitle>
          {appendFaceOpen && (
            <EnrollScanner
              key={`${id}-${enrollFaceAppendMode ? 'append' : 'new'}`}
              employeeId={id}
              append={enrollFaceAppendMode}
              onExit={() => setAppendFaceOpen(false)}
              onComplete={() => setAppendFaceOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={portraitOpen} onOpenChange={setPortraitOpen}>
        <DialogContent className="max-h-[95dvh] max-w-4xl overflow-hidden bg-ink p-2 sm:p-3">
          <DialogTitle className="sr-only">Ảnh chân dung của {data.fullName}</DialogTitle>
          <img
            src={portraitUrl ?? undefined}
            alt={`Ảnh chân dung của ${data.fullName}`}
            className="mx-auto max-h-[88dvh] max-w-full rounded-lg object-contain"
          />
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!fullImageUrl}
        onOpenChange={(open) => {
          if (!open) setFullImageUrl(null);
        }}
      >
        <DialogContent className="max-h-[95dvh] max-w-4xl overflow-hidden bg-ink p-2 sm:p-3">
          <DialogTitle className="sr-only">Xem ảnh tài liệu</DialogTitle>
          {fullImageUrl && (
            <div className="flex max-h-[88dvh] w-full items-center justify-center">
              <img
                src={fullImageUrl}
                alt="Ảnh tài liệu nhân viên"
                className="max-h-[88dvh] max-w-full rounded-lg object-contain"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={resetPasswordOpen} onOpenChange={setResetPasswordOpen}>
        <DialogContent className="p-6">
          <DialogTitle>Đặt lại mật khẩu nhân viên</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-ink-muted">
            Mật khẩu mới là mật khẩu tạm. Nhân viên sẽ được yêu cầu đổi sau khi đăng nhập.
          </DialogDescription>
          <form
            className="mt-5 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!data.user) return;
              resetPassword.mutate(
                { password: temporaryPassword, currentPassword: resetActorPassword },
                {
                  onSuccess: () => {
                    setResetPasswordOpen(false);
                    setResetActorPassword('');
                    setTemporaryPassword('');
                  },
                },
              );
            }}
          >
            <div>
              <Label>Mật khẩu admin hiện tại</Label>
              <Input
                type="password"
                autoComplete="current-password"
                value={resetActorPassword}
                onChange={(event) => setResetActorPassword(event.target.value)}
                required
              />
            </div>
            <div>
              <Label>Mật khẩu tạm mới</Label>
              <Input
                type="password"
                autoComplete="new-password"
                minLength={8}
                value={temporaryPassword}
                onChange={(event) => setTemporaryPassword(event.target.value)}
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button type="button" variant="secondary">
                  Hủy
                </Button>
              </DialogClose>
              <Button type="submit" disabled={resetPassword.isPending}>
                {resetPassword.isPending ? 'Đang đặt lại…' : 'Đặt lại'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={permanentDeleteOpen} onOpenChange={setPermanentDeleteOpen}>
        <DialogContent className="p-6">
          <DialogTitle>Xóa vĩnh viễn nhân viên</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-ink-muted">
            Xóa tài khoản, lịch sử chấm công, lương, ca làm, hồ sơ và dữ liệu nhân sự của{' '}
            {data.fullName}. Hành động này không thể hoàn tác.
          </DialogDescription>
          <form className="mt-5 space-y-4" onSubmit={onPermanentDelete}>
            <div>
              <Label>Mật khẩu hiện tại của admin</Label>
              <Input
                type="password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                autoComplete="current-password"
                required
              />
            </div>
            {eligibility && !eligibility.canDelete && (
              <p className="rounded-lg bg-accent-pink/15 px-3 py-2 text-sm text-pink-700">
                Sẽ xóa {eligibility.total} bản ghi lịch sử liên quan.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button type="button" variant="secondary">
                  Hủy
                </Button>
              </DialogClose>
              <Button type="submit" variant="danger" disabled={del.isPending}>
                Xóa
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <EmploymentUpdateDialog
        employeeId={id}
        currentStatus={data.workStatus}
        currentExitDate={data.exitDate}
        currentEmploymentType={data.employmentType}
        probationDays={data.probationDays ?? 20}
        onOpen={employmentUpdateOpen}
        onClose={() => setEmploymentUpdateOpen(false)}
        onSaved={() => {
          void refetch();
        }}
      />
    </div>
  );
}

function computeAutoOfficialDateIso(joinDate: string, probationDays: number): string {
  const [y, m, d] = joinDate.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return joinDate.slice(0, 10);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + Math.max(0, Math.trunc(probationDays || 0)));
  return dt.toISOString().slice(0, 10);
}

function computeScheduleHoursClient(
  ws?: {
    startTime: string;
    endTime: string;
    secondStartTime?: string | null;
    secondEndTime?: string | null;
  } | null,
): number | null {
  if (!ws) return null;
  const seg = (s: string, e: string) => {
    const [sh, sm] = s.split(':').map(Number);
    const [eh, em] = e.split(':').map(Number);
    if (
      !Number.isFinite(sh) ||
      !Number.isFinite(sm) ||
      !Number.isFinite(eh) ||
      !Number.isFinite(em)
    ) {
      return 0;
    }
    const smTotal = sh * 60 + sm;
    const emTotal = eh * 60 + em;
    return emTotal > smTotal ? emTotal - smTotal : emTotal + 1440 - smTotal;
  };
  let mins = seg(ws.startTime, ws.endTime);
  if (ws.secondStartTime && ws.secondEndTime) {
    mins += seg(ws.secondStartTime, ws.secondEndTime);
  }
  return mins > 0 ? Math.round((mins / 60) * 100) / 100 : null;
}

function ContactIcon() {
  return <ShieldCheck className="size-5" />;
}
function ProfileCard({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-card border border-border bg-card p-4 shadow-card md:p-5 md:shadow-none">
      <h3 className="flex items-center gap-2 text-base font-semibold sm:text-lg [&_svg]:text-purple-700">
        {icon}
        {title}
      </h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}
function ProfileField({ label, value }: { label: string; value?: string | null }) {
  const displayValue = value || '';
  return (
    <div className="min-w-0 border-b border-border py-2 last:border-b-0" title={value || undefined}>
      <span className="block truncate text-xs text-ink-muted">{label}</span>
      <span className="mt-0.5 block truncate whitespace-nowrap text-sm font-medium">
        {displayValue}
      </span>
    </div>
  );
}
function tenure(joinDate: string, exitDate?: string | null, activePaidMonths?: number) {
  if (
    activePaidMonths !== undefined &&
    Number.isFinite(activePaidMonths) &&
    activePaidMonths >= 1
  ) {
    const wholeMonths = Math.floor(activePaidMonths + 1e-6);
    const years = Math.floor(wholeMonths / 12);
    const remainingMonths = wholeMonths % 12;
    return (
      [years ? `${years} năm` : null, remainingMonths ? `${remainingMonths} tháng` : null]
        .filter(Boolean)
        .join(' ') || '0 tháng'
    );
  }
  const toCalendarDate = (value: string) => {
    const [year, month, day] = value.slice(0, 10).split('-').map(Number);
    if (!year || !month || !day) return null;
    return new Date(Date.UTC(year, month - 1, day));
  };
  const start = toCalendarDate(joinDate);
  const today = toCalendarDate(vnTodayIso());
  const parsedExit = exitDate ? toCalendarDate(exitDate) : null;
  const end = parsedExit && today && parsedExit.getTime() < today.getTime() ? parsedExit : today;
  if (!start || !end) return '';

  let months =
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
  if (end.getUTCDate() < start.getUTCDate()) months--;
  if (months < 0) return '';
  if (months === 0) return `${Math.floor((end.getTime() - start.getTime()) / 86_400_000)} ngày`;

  const years = Math.floor(months / 12);
  const remainingMonths = months % 12;
  return [years ? `${years} năm` : null, remainingMonths ? `${remainingMonths} tháng` : null]
    .filter(Boolean)
    .join(' ');
}

function isImageDocument(fileName: string, fileUrl: string): boolean {
  if (isIdentityCardDocument(fileName, 'front') || isIdentityCardDocument(fileName, 'back')) {
    return true;
  }
  const cleanUrlPath = fileUrl.split('?')[0]?.toLowerCase() ?? '';
  return (
    /\.(?:jpe?g|png|webp|gif|bmp|avif)$/i.test(fileName) ||
    /\.(?:jpe?g|png|webp|gif|bmp|avif)$/i.test(cleanUrlPath)
  );
}

function DocsTab({
  employeeId,
  documents,
  onPreviewImage,
}: {
  employeeId: string;
  documents: { id: string; docType: string; fileUrl: string; fileName: string; status: string }[];
  onPreviewImage: (url: string) => void;
}) {
  const upload = useUploadDocument(employeeId);
  const del = useDeleteDocument(employeeId);
  const [docType, setDocType] = useState('KTP');

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) upload.mutate({ file, docType }, { onSuccess: () => (e.target.value = '') });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-card border border-border bg-card p-4 shadow-card">
        <div className="w-40">
          <Label>Loại tài liệu</Label>
          <Select value={docType} onChange={(e) => setDocType(e.target.value)}>
            {DOC_TYPES.map((t) => (
              <option key={t} value={t}>
                {DOC_TYPE_LABEL[t] ?? t}
              </option>
            ))}
          </Select>
        </div>
        <Button asChild variant="secondary" disabled={upload.isPending}>
          <label className="cursor-pointer">
            <Upload /> {upload.isPending ? 'Đang tải lên…' : 'Tải tệp lên'}
            <input type="file" className="hidden" onChange={onFile} disabled={upload.isPending} />
          </label>
        </Button>
      </div>

      {documents.length ? (
        <div className="overflow-hidden rounded-card border border-border bg-card shadow-card">
          {documents.map((d) => {
            const previewable = isImageDocument(d.fileName, d.fileUrl);
            return (
              <div
                key={d.id}
                className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 last:border-0"
              >
                <div className="flex min-w-0 items-center gap-3">
                  {previewable ? (
                    <button
                      type="button"
                      onClick={() => onPreviewImage(d.fileUrl)}
                      aria-label={`Xem ảnh ${d.fileName}`}
                      className="aspect-[85.6/53.98] w-24 shrink-0 overflow-hidden rounded-lg border border-border bg-canvas focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700"
                    >
                      <img
                        src={d.fileUrl}
                        alt={d.fileName}
                        className="h-full w-full object-contain"
                      />
                    </button>
                  ) : (
                    <FileText className="size-4 shrink-0 text-ink-subtle" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{d.fileName}</div>
                    <div className="mt-0.5 text-xs text-ink-subtle">
                      <StatusBadge status={d.docType} /> <StatusBadge status={d.status} />
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button asChild variant="ghost" size="icon">
                    <a href={d.fileUrl} target="_blank" rel="noreferrer" aria-label="Mở tệp">
                      <ExternalLink />
                    </a>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => del.mutate(d.id)}
                    aria-label="Xóa tài liệu"
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <EmptyState title="Chưa có tài liệu" />
      )}
    </div>
  );
}
