'use client';

import { useEffect, useRef, useState } from 'react';
import { FilePenLine, ImageOff, Pencil, RotateCw, ShieldAlert, Trash2, X } from 'lucide-react';
import type { ColumnDef } from '@tanstack/react-table';
import { StatusBadge } from '@/components/shared/status-badge';
import { AttendanceStatusBadges } from '@/features/attendance/attendance-status-badges';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { MoneyInput } from '@/components/ui/money-input';
import { Select } from '@/components/ui/select';
import { TimeInput } from '@/components/ui/time-input';
import { useAuthStore } from '@/stores/auth-store';
import { formatCurrency } from '@/lib/utils';
import { formatVnDate, formatVnDateTime, formatVnTime } from '@/lib/vn-time';
import { api, resolveClientUrl } from '@/lib/api-client';
import {
  ApprovalRequestDialog,
  type ApprovalRequest,
} from '@/features/approvals/approval-request-dialog';
import { CorrectionRequestDialog } from '@/features/approvals/correction-request-dialog';
import { useEmployees } from '@/features/employees/api';
import {
  applyUpdatedSessionToRecord,
  attendanceDateTimeToIso,
  buildUpdateAttendanceSessionPayload,
  isValidAttendanceTimeInput as isValidTimeInput,
  type AttendanceSessionEditDraft,
} from '@/features/attendance/attendance-session-edit';
import {
  useAttendanceCorrectionRequests,
  type AttendanceCorrectionRequest,
  useEligibleLocations,
  useManualAttendanceWorkSchedules,
  useReviewAttendanceApproval,
  useDeleteAttendanceApprovalRequest,
  useUpdateAttendanceAdjustment,
  useUpdateAttendanceSession,
  useDeleteAttendanceSession,
  useCreateAttendanceSession,
  type AttendanceRecord,
} from '@/features/attendance/api';

export function timeOf(v?: string | null) {
  return formatVnTime(v);
}

export function dateOf(v: string) {
  return formatVnDate(v);
}

function inputTimeOf(v?: string | null) {
  if (v && /^\d{0,2}:\d{0,2}(:\d{0,2})?$/.test(v)) return v;
  return v
    ? new Date(v).toLocaleTimeString('en-GB', {
        timeZone: 'Asia/Ho_Chi_Minh',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '';
}

export function ApprovalStatus({ status }: { status: AttendanceRecord['approvalDisplayStatus'] }) {
  if (!status) return null;
  return <StatusBadge status={status} />;
}

function actualSessionOf(record: AttendanceRecord, sequence: number) {
  const actualSessions = record.actual?.sessions?.filter(
    (item) => item.source !== 'APPROVED_OVERLAY',
  );
  if (actualSessions?.length) {
    return actualSessions.find((item) => item.sequence === sequence);
  }
  return record.sessions?.find((item) => item.sequence === sequence);
}

function effectiveSessionOf(record: AttendanceRecord, sequence: number) {
  if (!record.effective?.hasApprovedOverlay) return null;
  return record.effective.sessions?.find((item) => item.sequence === sequence) ?? null;
}

function sessionTime(record: AttendanceRecord, sequence: number, kind: 'in' | 'out') {
  const session = actualSessionOf(record, sequence);
  return timeOf(kind === 'in' ? session?.checkInAt : session?.checkOutAt);
}

function formatEffectiveSessionLine(record: AttendanceRecord, sequence: number): string | null {
  const eff = effectiveSessionOf(record, sequence);
  if (!eff) return null;
  const actual = actualSessionOf(record, sequence);
  const effIn = formatVnTime(eff.checkInAt, { seconds: false });
  const effOut = formatVnTime(eff.checkOutAt, { seconds: false });
  const actIn = formatVnTime(actual?.checkInAt, { seconds: false });
  const actOut = formatVnTime(actual?.checkOutAt, { seconds: false });
  if (!effIn && !effOut) return null;
  if (effIn === actIn && effOut === actOut && eff.source !== 'APPROVED_OVERLAY') return null;
  return `${effIn || '—'}–${effOut || '—'}`;
}

function SessionSourceTag({ source }: { source?: string | null }) {
  if (source === 'ADMIN_EDIT') {
    return <Badge tone="purple">Quản lý sửa</Badge>;
  }
  return null;
}

function EffectiveOverlaySummaryBox({ record }: { record: AttendanceRecord }) {
  const effective = record.effective;
  if (!effective?.hasApprovedOverlay) return null;
  const sources = record.appliedSources ?? [];
  const effSessions = [...(effective.sessions ?? [])].sort((a, b) => a.sequence - b.sequence);
  const effectiveBranch = effective.attendanceBranchName ?? effective.branchName ?? null;
  const effectiveSchedule = effective.schedule
    ? `${effective.schedule.name} (${effective.schedule.startTime}–${effective.schedule.endTime}${
        effective.schedule.secondStartTime && effective.schedule.secondEndTime
          ? ` · ${effective.schedule.secondStartTime}–${effective.schedule.secondEndTime}`
          : ''
      })`
    : null;

  return (
    <section
      data-testid="attendance-effective-overlay"
      className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-emerald-950">Hiệu lực tính công</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          {sources.map((src) => (
            <Badge key={`${src.source}-${src.requestId}-${src.domain}`} tone="mint">
              {src.label}
            </Badge>
          ))}
          {effective.statusFlags?.includes('WRONG_SHIFT') ? (
            <StatusBadge status="WRONG_SHIFT" />
          ) : null}
          {effective.statusFlags?.includes('FORGOT_CHECKOUT') ? (
            <StatusBadge status="FORGOT_CHECKOUT" />
          ) : null}
        </div>
      </div>

      {effectiveSchedule || effectiveBranch ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <p className="text-xs text-emerald-900/75">Ca hiệu lực</p>
            <p className="mt-0.5 font-medium text-emerald-950">{effectiveSchedule ?? '—'}</p>
          </div>
          <div>
            <p className="text-xs text-emerald-900/75">Chi nhánh</p>
            <p className="mt-0.5 font-medium text-emerald-950">{effectiveBranch ?? '—'}</p>
          </div>
        </div>
      ) : null}

      {effSessions.length > 0 ? (
        <div className={effSessions.length > 1 ? 'grid gap-2.5 sm:grid-cols-2' : 'space-y-2'}>
          {effSessions.map((session) => (
            <div
              key={`${session.id ?? 'overlay'}-${session.sequence}`}
              className="rounded-lg bg-white/85 px-3 py-2"
            >
              <div className="flex items-center justify-between gap-2 text-xs text-emerald-900/80">
                <span className="font-medium">
                  {effSessions.length > 1 ? `Ca ${session.sequence}` : 'Giờ tính công'}
                </span>
                {session.attendanceBranchName ? <span>{session.attendanceBranchName}</span> : null}
              </div>
              <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-medium tabular-nums text-emerald-950">
                <span>
                  <span className="text-emerald-800/80">In:</span>{' '}
                  {formatVnTime(session.checkInAt, { seconds: false }) || '—'}
                </span>
                <span className="text-emerald-700/40">·</span>
                <span>
                  <span className="text-emerald-800/80">Out:</span>{' '}
                  {formatVnTime(session.checkOutAt, { seconds: false }) || '—'}
                </span>
              </p>
            </div>
          ))}
        </div>
      ) : null}

      {effective.hasApprovedLeave ||
      effective.latePenaltyWaived ||
      effective.earlyLeavePenaltyWaived ||
      effective.overtimeApprovedMinutes > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {effective.hasApprovedLeave ? (
            <Badge tone="purple">{effective.leaveTypeName || 'Nghỉ phép'}</Badge>
          ) : null}
          {effective.latePenaltyWaived ? <Badge tone="mint">Miễn phạt muộn</Badge> : null}
          {effective.earlyLeavePenaltyWaived ? <Badge tone="mint">Miễn phạt về sớm</Badge> : null}
          {effective.overtimeApprovedMinutes > 0 ? (
            <Badge tone="cyan">OT duyệt {effective.overtimeApprovedMinutes}p</Badge>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function duration(minutes?: number) {
  if (minutes == null) return '';
  return `${new Intl.NumberFormat('vi-VN', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(minutes / 60)}`;
}

function timeInputOf(value?: string | null) {
  return value
    ? new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Ho_Chi_Minh',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      }).format(new Date(value))
    : '';
}

function formatMoney(value?: number | null) {
  return formatCurrency(value ?? 0);
}

function moneyValue(value: string) {
  const digits = value.replace(/\D/g, '');
  return digits ? Number(digits) : undefined;
}

function dateTimeOf(value?: string | null) {
  return formatVnDateTime(value);
}

const approvalReasonLabel: Record<string, string> = {
  WRONG_SCHEDULE: 'Đổi/Bổ sung ca',
  GPS_UNAVAILABLE: 'Lỗi GPS',
  GPS_PERMISSION_DENIED: 'Chưa cấp quyền GPS',
  OUTSIDE_GEOFENCE: 'Ngoài điểm chấm công',
  CAMERA_PERMISSION_DENIED: 'Không cấp quyền camera',
  FACE_UNRECOGNIZED: 'Lỗi nhận diện',
  MISSED_PUNCH: 'Quên chấm công',
  LATE_ARRIVAL: 'Xin đi muộn',
  OVERTIME: 'Làm thêm giờ',
  OTHER: 'Lý do khác',
};

function approvalItemDetail(item: NonNullable<AttendanceRecord['approvalItems']>[number]) {
  const hasShift2 = Boolean(item.proposedCheckIn2 || item.proposedCheckOut2);
  const proposedParts = [
    item.proposedCheckIn && `${hasShift2 ? 'In 1' : 'In'}: ${inputTimeOf(item.proposedCheckIn)}`,
    item.proposedCheckOut &&
      `${hasShift2 ? 'Out 1' : 'Out'}: ${inputTimeOf(item.proposedCheckOut)}`,
    item.proposedCheckIn2 && `In 2: ${inputTimeOf(item.proposedCheckIn2)}`,
    item.proposedCheckOut2 && `Out 2: ${inputTimeOf(item.proposedCheckOut2)}`,
  ]
    .filter(Boolean)
    .join(' · ');
  if (item.type === 'WRONG_SCHEDULE') {
    if (item.manualScheduleTimes?.startTime && item.manualScheduleTimes?.endTime) {
      const m = item.manualScheduleTimes;
      return m.secondStartTime && m.secondEndTime
        ? `Ca thủ công · Ca 1: ${m.startTime}–${m.endTime} · Ca 2: ${m.secondStartTime}–${m.secondEndTime}`
        : `Ca thủ công: ${m.startTime}–${m.endTime}`;
    }
    return item.workScheduleName
      ? `Chuyển sang ca: ${item.workScheduleName}`
      : 'Chuyển sang ca đã chọn';
  }
  if (item.type === 'MISSED_PUNCH')
    return (
      proposedParts ||
      `In 1: ${dateTimeOf(item.proposedCheckIn)} · Out 1: ${dateTimeOf(item.proposedCheckOut)}`
    );
  if (item.type === 'LATE_ARRIVAL') {
    return item.proposedCheckIn
      ? `Giờ dự kiến đến: ${inputTimeOf(item.proposedCheckIn)}`
      : 'Xin miễn phạt đi muộn';
  }
  if (item.type === 'OVERTIME') {
    if (item.manualScheduleTimes?.startTime && item.manualScheduleTimes?.endTime) {
      const m = item.manualScheduleTimes;
      return m.secondStartTime && m.secondEndTime
        ? `Ca thủ công · Ca 1: ${m.startTime}–${m.endTime} · Ca 2: ${m.secondStartTime}–${m.secondEndTime}`
        : `Ca thủ công: ${m.startTime}–${m.endTime}`;
    }
    return `Xin ${item.overtimeMinutes ?? 0} phút${item.decision === 'APPROVED' ? ` · Duyệt ${item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? 0} phút` : ''}`;
  }
  if (['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(item.type))
    return proposedParts
      ? `Cập nhật lại điểm chấm đã chọn · ${proposedParts}`
      : 'Cập nhật lại điểm chấm đã chọn';
  if (item.type === 'FACE_UNRECOGNIZED')
    return proposedParts
      ? `Gắn lại lượt chấm cho tài khoản đã chọn · ${proposedParts}`
      : 'Gắn lại lượt chấm cho tài khoản đã chọn';
  return null;
}

export function AuditThumbnail({
  src,
  alt,
  attendanceId,
  employeeId,
  workDate,
  sequence,
  photoType,
}: {
  src?: string | null;
  alt: string;
  attendanceId: string;
  employeeId: string;
  workDate: string;
  sequence: number;
  photoType: 'checkIn' | 'checkOut';
}) {
  const [open, setOpen] = useState(false);
  const [freshSrc, setFreshSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [thumbStatus, setThumbStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const thumbImgRef = useRef<HTMLImageElement | null>(null);
  const resolvedSrc = src ? resolveClientUrl(src) : '';
  const resolvedFreshSrc = freshSrc ? resolveClientUrl(freshSrc) : null;

  useEffect(() => {
    if (!resolvedSrc) return;
    const img = thumbImgRef.current;
    if (img?.complete) {
      setThumbStatus(img.naturalWidth > 0 ? 'loaded' : 'error');
    } else {
      setThumbStatus('loading');
    }
  }, [resolvedSrc]);

  if (!src) return null;

  const loadFullImage = async () => {
    setOpen(true);
    setLoading(true);
    setFailed(false);
    try {
      // Attendance list URLs expire after five minutes. Refresh on demand so an older page still opens the image.
      const { data } = await api.get<AttendanceRecord[]>('/attendance', {
        params: { date: workDate.slice(0, 10), employeeId },
      });
      const session = data
        .find((record) => record.id === attendanceId)
        ?.sessions?.find((item) => item.sequence === sequence);
      const url = photoType === 'checkIn' ? session?.checkInPhoto : session?.checkOutPhoto;
      if (!url) throw new Error('Attendance photo is unavailable');
      setFreshSrc(url);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="block w-fit"
        onClick={(event) => {
          event.stopPropagation();
          void loadFullImage();
        }}
        title={
          thumbStatus === 'error' ? 'Ảnh tạm chưa tải được — bấm để thử mở lại' : 'Bấm để mở ảnh'
        }
        aria-label={`Mở ${alt}`}
      >
        {thumbStatus === 'error' ? (
          <span
            className="flex size-11 flex-col items-center justify-center rounded-lg border border-dashed border-amber-300 bg-amber-50/70 text-amber-700"
            role="img"
            aria-label={`${alt} tạm chưa tải được`}
          >
            <ImageOff className="size-4" aria-hidden="true" />
          </span>
        ) : (
          /* eslint-disable-next-line @next/next/no-img-element -- signed audit URLs must bypass the Next optimizer. */
          <img
            ref={thumbImgRef}
            src={resolvedSrc}
            alt={alt}
            width={44}
            height={44}
            loading="lazy"
            decoding="async"
            onLoad={() => setThumbStatus('loaded')}
            onError={() => setThumbStatus('error')}
            className="size-11 rounded-lg border border-border object-cover"
          />
        )}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl p-4">
          <DialogTitle>{alt}</DialogTitle>
          {loading ? (
            <div
              className="flex min-h-48 items-center justify-center text-sm text-ink-muted"
              role="status"
            >
              Đang tải ảnh…
            </div>
          ) : failed ? (
            <div className="flex min-h-48 flex-col items-center justify-center gap-3 px-4 text-center text-sm text-ink-muted">
              <ImageOff className="size-6 text-amber-600" aria-hidden="true" />
              <p>
                Ảnh chấm công tạm chưa tải được (tệp có thể chưa có hoặc kết nối lưu trữ đang gián
                đoạn).
              </p>
              <Button type="button" variant="secondary" onClick={() => void loadFullImage()}>
                <RotateCw className="size-4" aria-hidden="true" />
                Thử lại
              </Button>
            </div>
          ) : resolvedFreshSrc ? (
            // eslint-disable-next-line @next/next/no-img-element -- signed audit URLs must bypass the Next optimizer.
            <img
              src={resolvedFreshSrc}
              alt={alt}
              onLoad={() => setThumbStatus('loaded')}
              onError={() => setFailed(true)}
              className="max-h-[75vh] w-full rounded-lg object-contain"
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

export const RECORD_COLUMNS: ColumnDef<AttendanceRecord>[] = [
  {
    id: 'workDate',
    header: 'Ngày',
    size: 95,
    cell: ({ row }) => dateOf(row.original.workDate),
  },
  {
    accessorKey: 'employee',
    header: 'Nhân viên',
    size: 120,
    cell: ({ row }) => (
      <div>
        <button
          type="button"
          className="font-medium hover:text-accent-purple hover:underline"
          title="Xem chi tiết ngày chấm"
        >
          {row.original.employee.fullName}
        </button>
        <div className="text-xs text-ink-subtle">{row.original.employee.employeeNo}</div>
      </div>
    ),
  },
  {
    id: 'session1',
    header: 'Ca 1',
    size: 140,
    cell: ({ row }) => {
      const session = row.original.sessions?.find((item) => item.sequence === 1);
      const effectiveLine = formatEffectiveSessionLine(row.original, 1);
      return (
        <div className="flex min-w-64 items-center gap-2">
          <div className="grid shrink-0 gap-1 whitespace-nowrap tabular-nums">
            <span>In: {sessionTime(row.original, 1, 'in') || '—'}</span>
            <span>Out: {sessionTime(row.original, 1, 'out') || '—'}</span>
            {effectiveLine ? (
              <span className="text-xs font-medium text-emerald-700">
                Hiệu lực: {effectiveLine}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-1">
            {session?.checkInPhoto ? (
              <AuditThumbnail
                src={session.checkInPhoto}
                alt="Ảnh In ca 1"
                attendanceId={row.original.id}
                employeeId={row.original.employee.id}
                workDate={row.original.workDate}
                sequence={1}
                photoType="checkIn"
              />
            ) : null}
            {session?.checkOutPhoto ? (
              <AuditThumbnail
                src={session.checkOutPhoto}
                alt="Ảnh Out ca 1"
                attendanceId={row.original.id}
                employeeId={row.original.employee.id}
                workDate={row.original.workDate}
                sequence={1}
                photoType="checkOut"
              />
            ) : null}
          </div>
        </div>
      );
    },
  },
  {
    id: 'session2',
    header: 'Ca 2',
    size: 180,
    cell: ({ row }) => {
      const session = row.original.sessions?.find((item) => item.sequence === 2);
      const effectiveLine = formatEffectiveSessionLine(row.original, 2);
      return (
        <div className="flex min-w-64 items-center gap-2">
          <div className="grid shrink-0 gap-1 whitespace-nowrap tabular-nums">
            <span>In: {sessionTime(row.original, 2, 'in')}</span>
            <span>Out: {sessionTime(row.original, 2, 'out')}</span>
            {effectiveLine ? (
              <span className="text-xs font-medium text-emerald-700">
                Hiệu lực: {effectiveLine}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-1">
            {session?.checkInPhoto ? (
              <AuditThumbnail
                src={session.checkInPhoto}
                alt="Ảnh In ca 2"
                attendanceId={row.original.id}
                employeeId={row.original.employee.id}
                workDate={row.original.workDate}
                sequence={2}
                photoType="checkIn"
              />
            ) : null}
            {session?.checkOutPhoto ? (
              <AuditThumbnail
                src={session.checkOutPhoto}
                alt="Ảnh Out ca 2"
                attendanceId={row.original.id}
                employeeId={row.original.employee.id}
                workDate={row.original.workDate}
                sequence={2}
                photoType="checkOut"
              />
            ) : null}
          </div>
        </div>
      );
    },
  },
  {
    id: 'branch',
    header: 'Chi nhánh',
    size: 105,
    cell: ({ row }) => {
      const actualBranch =
        row.original.actual?.attendanceBranchName ??
        row.original.actual?.branchName ??
        row.original.attendanceBranchName ??
        '';
      const effectiveBranch = row.original.effective?.hasApprovedOverlay
        ? (row.original.effective.attendanceBranchName ?? row.original.effective.branchName ?? '')
        : '';
      return (
        <div className="grid gap-0.5">
          <span>{actualBranch}</span>
          {effectiveBranch && effectiveBranch !== actualBranch ? (
            <span className="text-xs font-medium text-emerald-700">
              Hiệu lực: {effectiveBranch}
            </span>
          ) : null}
        </div>
      );
    },
  },
  {
    id: 'schedule',
    header: 'Ca làm',
    size: 130,
    cell: ({ row }) => {
      const actualScheduleName =
        row.original.actual?.schedule?.name ?? row.original.workScheduleName ?? '';
      const effectiveScheduleName = row.original.effective?.hasApprovedOverlay
        ? (row.original.effective.schedule?.name ?? '')
        : '';
      return (
        <div className="grid gap-1">
          <span>{actualScheduleName}</span>
          {row.original.workScheduleTimes?.length ? (
            <span className="text-xs tabular-nums text-ink-muted">
              {row.original.workScheduleTimes.join(' · ')}
            </span>
          ) : null}
          {effectiveScheduleName && effectiveScheduleName !== actualScheduleName ? (
            <span className="text-xs font-medium text-emerald-700">
              Hiệu lực: {effectiveScheduleName}
            </span>
          ) : null}
          {row.original.exceptionType === 'WRONG_SCHEDULE' && (
            <span className="text-xs font-medium text-amber-700">Sai lịch</span>
          )}
        </div>
      );
    },
  },
  {
    id: 'totalHours',
    header: 'Tổng giờ',
    size: 70,
    cell: ({ row }) => duration(row.original.totalMinutes),
  },
  {
    id: 'late',
    header: 'Muộn',
    size: 90,
    cell: ({ row }) => (
      <div className="grid justify-items-center gap-1 text-center">
        <span>{row.original.lateMinutes == null ? '' : `${row.original.lateMinutes}p`}</span>
        <span className="text-sm text-ink-muted">
          {row.original.latePenalty == null ? '' : formatCurrency(row.original.latePenalty)}
        </span>
      </div>
    ),
  },
  {
    accessorKey: 'matchScore',
    header: 'Độ khớp',
    size: 70,
    cell: ({ row }) =>
      row.original.matchScore != null ? `${Math.round(row.original.matchScore * 100)}%` : '',
  },
  {
    accessorKey: 'status',
    header: 'Trạng thái',
    size: 130,
    cell: ({ row }) => {
      const eff = row.original.effective;
      const sources = row.original.appliedSources ?? [];
      return (
        <div className="flex flex-col items-start gap-1">
          <AttendanceStatusBadges
            status={eff?.status ?? row.original.status}
            isWrongShift={eff?.isWrongShift ?? row.original.isWrongShift}
            isForgotCheckout={eff?.isForgotCheckout ?? row.original.isForgotCheckout}
            isRootedDevice={row.original.isRootedDevice}
            statusFlags={eff?.statusFlags ?? row.original.statusFlags}
          />
          {eff?.hasApprovedOverlay && sources.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {sources.map((src) => (
                <Badge key={`${src.source}-${src.requestId}-${src.domain}`} tone="mint">
                  {src.label}
                </Badge>
              ))}
            </div>
          ) : null}
        </div>
      );
    },
  },
  {
    accessorKey: 'approvalDisplayStatus',
    header: 'Phê duyệt',
    size: 120,
    cell: ({ row }) => {
      const record = row.original;
      const items = record.approvalItems ?? [];
      const reason = items[0]?.type ?? record.approvalReasons?.[0] ?? record.exceptionType;
      const approvalLabel =
        record.approvalCorrectionReason || (reason ? (approvalReasonLabel[reason] ?? reason) : '');
      return (
        <div className="grid justify-items-center gap-1 text-center">
          <span>{approvalLabel}</span>
          {items[0] && !record.approvalCorrectionReason ? (
            <StatusBadge status={items[0].decision} />
          ) : (
            <ApprovalStatus
              status={
                record.approvalDisplayStatus ??
                (reason || record.approvalRequestNote ? record.approvalStatus : null)
              }
            />
          )}
        </div>
      );
    },
  },
];

export const COMPANY_HISTORY_COLUMNS = RECORD_COLUMNS.filter((column) => column.id !== 'workDate');

export function ConfirmDeleteDialog({
  open,
  title,
  description,
  pending,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  pending?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-6">
        <DialogTitle className="text-lg font-bold">{title}</DialogTitle>
        <DialogDescription className="mt-2">{description}</DialogDescription>
        <div className="mt-6 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            Hủy
          </Button>
          <Button type="button" variant="danger" disabled={pending} onClick={onConfirm}>
            {pending ? 'Đang xóa…' : 'Xóa'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AttendanceApprovalSummary({
  record,
  onDetails,
}: {
  record: AttendanceRecord;
  onDetails: () => void;
}) {
  const item = record.approvalItems?.[0];
  if (!record.approvalRequestNote && !item) return null;
  return (
    <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-sm">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-amber-950">Đơn xin duyệt</h3>
          <p className="mt-1 text-amber-950">
            Loại xin duyệt:{' '}
            {approvalReasonLabel[item?.type ?? 'OTHER'] ?? item?.type ?? 'Cập nhật chấm công'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <StatusBadge
            status={item?.decision ?? record.approvalDisplayStatus ?? record.approvalStatus}
          />
          <Button type="button" size="sm" variant="secondary" onClick={onDetails}>
            Chi tiết
          </Button>
        </div>
      </div>
    </section>
  );
}

function ApprovalItemsReviewer({
  record,
  onDeleted,
}: {
  record: AttendanceRecord;
  onDeleted?: () => void;
}) {
  const review = useReviewAttendanceApproval();
  const deleteApproval = useDeleteAttendanceApprovalRequest();
  const canDeleteApproval = useAuthStore(
    (state) =>
      state.hasPermission('attendance:delete') ||
      state.hasPermission('attendance-correction:delete') ||
      state.hasPermission('attendance:review'),
  );
  const canUpdateAttendance = useAuthStore((state) => state.hasPermission('attendance:update'));
  const [reviewNote, setReviewNote] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const { data: schedules } = useManualAttendanceWorkSchedules();
  const { data: locations } = useEligibleLocations(record.employee.id);
  const { data: employees } = useEmployees({
    pageSize: 100,
    sortBy: 'fullName',
    sortOrder: 'asc',
  });
  type ReviewItem = NonNullable<AttendanceRecord['approvalItems']>[number] & {
    proposedCheckIn?: string;
    proposedCheckOut?: string;
    workScheduleId?: string;
    branchLocationId?: string;
    targetEmployeeId?: string;
    overtimeApprovedMinutes?: number;
  };
  const [item, setItem] = useState<ReviewItem>(
    () =>
      record.approvalItems?.[0] ?? {
        type: record.exceptionType ?? 'OTHER',
        decision: 'PENDING',
      },
  );
  const [editingItem, setEditingItem] = useState<string | null>(null);
  const updateItem = (patch: Partial<ReviewItem>) =>
    setItem((current) => ({ ...current, ...patch }));
  const workDate = record.workDate.slice(0, 10);
  const toWorkDateIso = (value?: string) => {
    if (!value) return undefined;
    const date = value.includes('T') ? new Date(value) : new Date(`${workDate}T${value}:00+07:00`);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  };
  const reasonDetail = (entry: ReviewItem) => {
    if (entry.type === 'WRONG_SCHEDULE')
      return `Đổi từ: ${record.workScheduleName ?? 'ca hiện tại'} → ${entry.workScheduleName ?? 'ca đã chọn'}`;
    return approvalItemDetail(entry);
  };
  const saveDecision = (decision: 'APPROVED' | 'REJECTED' | 'NEEDS_MORE_INFO') => {
    if (decision === 'NEEDS_MORE_INFO') {
      review.mutate({
        id: record.id,
        decision,
        note: reviewNote.trim() || undefined,
      });
      return;
    }
    review.mutate({
      id: record.id,
      decision,
      note: reviewNote.trim() || undefined,
      ...(item.type === 'MISSED_PUNCH'
        ? {
            proposedCheckIn: toWorkDateIso(item.proposedCheckIn),
            proposedCheckOut: toWorkDateIso(item.proposedCheckOut),
            proposedCheckIn2: toWorkDateIso(item.proposedCheckIn2),
            proposedCheckOut2: toWorkDateIso(item.proposedCheckOut2),
            missingPunchPenalty: item.missingPunchPenalty ?? record.missingPunchPenalty ?? 0,
          }
        : {}),
      ...(item.type === 'WRONG_SCHEDULE'
        ? {
            workScheduleId: item.workScheduleId,
            workScheduleBranchIds: item.workScheduleBranchIds,
          }
        : {}),
      ...(['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(item.type)
        ? { branchLocationId: item.branchLocationId }
        : {}),
      ...(item.type === 'FACE_UNRECOGNIZED' ? { targetEmployeeId: item.targetEmployeeId } : {}),
      ...(item.type === 'OVERTIME'
        ? item.manualScheduleTimes
          ? { manualScheduleTimes: item.manualScheduleTimes }
          : {
              overtimeApprovedMinutes: item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? 0,
            }
        : {}),
    });
  };
  return (
    <div className="mt-3 space-y-2 rounded-xl border border-amber-200 bg-white/70 p-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-amber-950">Xử lý phê duyệt</h3>
          <p className="mt-1 rounded-lg bg-amber-100/70 px-3 py-2 text-sm text-amber-950">
            <span className="font-bold">Giải trình của nhân viên:</span>{' '}
            {record.approvalRequestNote || ''}
          </p>
        </div>
        {canDeleteApproval || (canUpdateAttendance && record.manualWorkScheduleName) ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="shrink-0 border border-red-300 bg-card text-red-600 hover:bg-red-50 hover:text-red-700"
            aria-label="Xóa phiếu xin duyệt"
            title="Xóa phiếu xin duyệt"
            disabled={deleteApproval.isPending}
            onClick={() => setDeleteOpen(true)}
          >
            <Trash2 />
          </Button>
        ) : null}
      </div>
      <div
        key={item.type}
        className={
          item.decision === 'REJECTED'
            ? 'rounded-lg bg-red-50 p-2 line-through opacity-70'
            : 'rounded-lg p-2'
        }
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-sm font-medium">
              {approvalReasonLabel[item.type] ?? item.type}
            </span>
            {reasonDetail(item) ? (
              <span className="text-sm font-semibold text-amber-900">— {reasonDetail(item)}</span>
            ) : null}
          </div>
          <div className="flex shrink-0 gap-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={`Sửa ${approvalReasonLabel[item.type] ?? item.type}`}
              onClick={() =>
                setEditingItem((current) => (current === item.type ? null : item.type))
              }
            >
              <Pencil />
            </Button>
          </div>
        </div>
        {item.type === 'MISSED_PUNCH' ? (
          <label className="mt-2 block max-w-xs text-xs font-medium text-ink-muted">
            Phạt quên chấm (đ)
            <Input
              className="mt-1 text-right"
              type="text"
              inputMode="numeric"
              value={new Intl.NumberFormat('vi-VN').format(
                item.missingPunchPenalty ?? record.missingPunchPenalty ?? 0,
              )}
              onChange={(event) => {
                const amount = event.target.value.replace(/\D/g, '');
                updateItem({
                  missingPunchPenalty: amount ? Number(amount) : 0,
                });
              }}
            />
          </label>
        ) : null}
        {editingItem === item.type ? (
          <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50/60 p-2">
            {item.type === 'MISSED_PUNCH' ? (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <label className="text-xs text-ink-muted">
                  In 1
                  <TimeInput
                    aria-label="In 1"
                    showSeconds={false}
                    className="mt-1"
                    value={inputTimeOf(item.proposedCheckIn)}
                    onChange={(proposedCheckIn) =>
                      updateItem({
                        proposedCheckIn,
                      })
                    }
                  />
                </label>
                <label className="text-xs text-ink-muted">
                  Out 1
                  <TimeInput
                    aria-label="Out 1"
                    showSeconds={false}
                    className="mt-1"
                    value={inputTimeOf(item.proposedCheckOut)}
                    onChange={(proposedCheckOut) =>
                      updateItem({
                        proposedCheckOut,
                      })
                    }
                  />
                </label>
                <label className="text-xs text-ink-muted">
                  In 2
                  <TimeInput
                    aria-label="In 2"
                    showSeconds={false}
                    className="mt-1"
                    value={inputTimeOf(item.proposedCheckIn2)}
                    onChange={(proposedCheckIn2) =>
                      updateItem({
                        proposedCheckIn2,
                      })
                    }
                  />
                </label>
                <label className="text-xs text-ink-muted">
                  Out 2
                  <TimeInput
                    aria-label="Out 2"
                    showSeconds={false}
                    className="mt-1"
                    value={inputTimeOf(item.proposedCheckOut2)}
                    onChange={(proposedCheckOut2) =>
                      updateItem({
                        proposedCheckOut2,
                      })
                    }
                  />
                </label>
              </div>
            ) : null}
            {item.type === 'WRONG_SCHEDULE' ? (
              <Select
                value={item.workScheduleId ?? ''}
                onChange={(event) => {
                  const schedule = schedules?.find((entry) => entry.id === event.target.value);
                  updateItem({
                    workScheduleId: event.target.value,
                    workScheduleName: schedule?.name,
                  });
                }}
              >
                <option value="">Giữ ca nhân viên đã chọn</option>
                {schedules?.map((schedule) => (
                  <option key={schedule.id} value={schedule.id}>
                    {schedule.name} · {schedule.startTime}–{schedule.endTime}
                  </option>
                ))}
              </Select>
            ) : null}
            {['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(
              item.type,
            ) ? (
              <Select
                value={item.branchLocationId ?? ''}
                onChange={(event) =>
                  updateItem({
                    branchLocationId: event.target.value,
                  })
                }
              >
                <option value="">Giữ điểm nhân viên đã chọn</option>
                {locations?.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.branchName}
                  </option>
                ))}
              </Select>
            ) : null}
            {item.type === 'FACE_UNRECOGNIZED' ? (
              <Select
                value={item.targetEmployeeId ?? ''}
                onChange={(event) =>
                  updateItem({
                    targetEmployeeId: event.target.value,
                  })
                }
              >
                <option value="">Giữ tài khoản nhân viên đã chọn</option>
                {employees?.items.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.fullName} · {employee.employeeNo}
                  </option>
                ))}
              </Select>
            ) : null}
            {item.type === 'OVERTIME' && !item.manualScheduleTimes ? (
              <label className="block text-sm font-medium">
                Phút làm thêm được duyệt (nhân viên xin {item.overtimeMinutes ?? 0})
                <Input
                  className="mt-1"
                  type="number"
                  min="0"
                  max="1440"
                  step="1"
                  value={item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? ''}
                  onChange={(event) =>
                    updateItem({
                      overtimeApprovedMinutes:
                        event.target.value === '' ? undefined : Number(event.target.value),
                    })
                  }
                />
              </label>
            ) : null}
          </div>
        ) : null}
      </div>
      <label className="block text-sm font-medium">
        Phản hồi của quản lý (áp dụng chung)
        <textarea
          value={reviewNote}
          onChange={(event) => setReviewNote(event.target.value)}
          maxLength={1000}
          className="mt-1 min-h-20 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm font-normal"
          placeholder="Nội dung phản hồi chung cho toàn bộ đơn (tùy chọn)"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="danger"
          disabled={review.isPending}
          onClick={() => saveDecision('REJECTED')}
        >
          {review.isPending ? 'Đang lưu…' : 'Từ chối'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={review.isPending || !reviewNote.trim()}
          onClick={() => saveDecision('NEEDS_MORE_INFO')}
        >
          Cần bổ sung
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={
            review.isPending ||
            (item.type === 'OVERTIME' &&
              !item.manualScheduleTimes &&
              (!Number.isInteger(item.overtimeApprovedMinutes ?? item.overtimeMinutes) ||
                (item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? -1) < 0 ||
                (item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? 1441) > 1440))
          }
          onClick={() => saveDecision('APPROVED')}
        >
          Duyệt
        </Button>
      </div>
      <ConfirmDeleteDialog
        open={deleteOpen}
        title={record.manualWorkScheduleName ? 'Xóa chấm công thủ công' : 'Xóa phiếu xin duyệt'}
        description={
          record.manualWorkScheduleName
            ? 'Xóa bản ghi chấm công thủ công đang chờ duyệt này?'
            : 'Xóa phiếu xin duyệt này? Lịch sử chấm công được giữ nguyên.'
        }
        pending={deleteApproval.isPending}
        onOpenChange={setDeleteOpen}
        onConfirm={() =>
          deleteApproval.mutate(record.id, {
            onSuccess: () => {
              setDeleteOpen(false);
              onDeleted?.();
            },
          })
        }
      />
    </div>
  );
}

export function AttendanceDayDialog({
  record: incomingRecord,
  onOpenChange,
  reviewMode = false,
  manageMode = false,
  canManageAttendance = false,
  onUpdated,
  onRequestCorrection,
}: {
  record: AttendanceRecord | null;
  onOpenChange: (open: boolean) => void;
  reviewMode?: boolean;
  manageMode?: boolean;
  canManageAttendance?: boolean;
  onUpdated?: () => void;
  onRequestCorrection?: (record: AttendanceRecord) => void;
}) {
  const [record, setRecord] = useState<AttendanceRecord | null>(incomingRecord);
  const currentEmployeeId = useAuthStore((state) => state.user?.employeeId);
  const canReviewAttendance = useAuthStore((state) => state.hasPermission('attendance:review'));
  const canManagePolicy = useAuthStore((state) => state.hasPermission('attendance-policy:update'));
  const canEditDirectTime = canManageAttendance;
  const canAdjustShift = canManageAttendance || canReviewAttendance || canManagePolicy;
  const canAccessEmployeeSubresources =
    manageMode ||
    canAdjustShift ||
    (Boolean(currentEmployeeId) && currentEmployeeId === record?.employee.id);
  const hasApprovedLateArrival = Boolean(
    record?.latePenaltyWaived ||
      record?.approvalItems?.some(
        (item) => item.type === 'LATE_ARRIVAL' && item.decision === 'APPROVED',
      ),
  );
  const updateAdjustment = useUpdateAttendanceAdjustment();
  const updateSession = useUpdateAttendanceSession();
  const deleteSession = useDeleteAttendanceSession();
  const createSession = useCreateAttendanceSession();
  const { data: schedules } = useManualAttendanceWorkSchedules(manageMode || canAdjustShift);
  const { data: eligibleLocations } = useEligibleLocations(
    canAccessEmployeeSubresources ? (record?.employee.id ?? '') : '',
  );
  const [editingRecord, setEditingRecord] = useState(false);
  const [scheduleId, setScheduleId] = useState('');
  const [manualScheduleTimes, setManualScheduleTimes] = useState({
    startTime: '',
    endTime: '',
    secondStartTime: '',
    secondEndTime: '',
  });
  const [latePenalty, setLatePenalty] = useState('');
  const [reward, setReward] = useState('');
  const [latePenaltyWaived, setLatePenaltyWaived] = useState(false);
  const [sessionEdits, setSessionEdits] = useState<Record<string, AttendanceSessionEditDraft>>({});
  const [newSession, setNewSession] = useState<{
    checkInAt: string;
    checkOutAt: string;
    checkInLocationId: string;
    checkOutLocationId: string;
  } | null>(null);
  const [deleteSessionId, setDeleteSessionId] = useState<{
    id: string;
    sequence: number;
  } | null>(null);
  const [approvalDetailOpen, setApprovalDetailOpen] = useState(false);
  const [selectedCorrection, setSelectedCorrection] = useState<AttendanceCorrectionRequest | null>(
    null,
  );
  const { data: dayCorrections } = useAttendanceCorrectionRequests(
    canAccessEmployeeSubresources ? (record?.id ?? '') : '',
  );
  const previousRecordIdRef = useRef<string | null>(incomingRecord?.id ?? null);
  useEffect(() => {
    const incomingId = incomingRecord?.id ?? null;
    const switchedRecord = incomingId !== previousRecordIdRef.current;
    previousRecordIdRef.current = incomingId;

    if (!switchedRecord && editingRecord) {
      return;
    }

    setRecord(incomingRecord);
    if (switchedRecord) {
      setEditingRecord(false);
      setSessionEdits({});
      setNewSession(null);
      setScheduleId('');
      setLatePenalty('');
      setReward('');
    }
    setLatePenaltyWaived(incomingRecord?.latePenaltyWaived ?? false);
    setManualScheduleTimes(
      incomingRecord?.manualScheduleTimes
        ? {
            startTime: incomingRecord.manualScheduleTimes.startTime,
            endTime: incomingRecord.manualScheduleTimes.endTime,
            secondStartTime: incomingRecord.manualScheduleTimes.secondStartTime ?? '',
            secondEndTime: incomingRecord.manualScheduleTimes.secondEndTime ?? '',
          }
        : {
            startTime: '',
            endTime: '',
            secondStartTime: '',
            secondEndTime: '',
          },
    );
  }, [incomingRecord, editingRecord]);
  const cancelEdit = () => {
    setEditingRecord(false);
    setScheduleId('');
    setLatePenalty('');
    setReward('');
    setLatePenaltyWaived(record?.latePenaltyWaived ?? false);
    setSessionEdits({});
    setNewSession(null);
    setManualScheduleTimes({
      startTime: '',
      endTime: '',
      secondStartTime: '',
      secondEndTime: '',
    });
  };
  const saveRecord = () => {
    if (!record) return;
    const hasSecondManualSession = Boolean(
      manualScheduleTimes.secondStartTime || manualScheduleTimes.secondEndTime,
    );
    if (
      scheduleId === 'MANUAL' &&
      (!manualScheduleTimes.startTime ||
        !manualScheduleTimes.endTime ||
        (hasSecondManualSession &&
          (!manualScheduleTimes.secondStartTime || !manualScheduleTimes.secondEndTime)))
    )
      return;
    if (
      scheduleId ||
      latePenalty ||
      reward ||
      latePenaltyWaived !== (record.latePenaltyWaived ?? false) ||
      Object.values(sessionEdits).some(
        (edit) => edit.checkInLocationId !== undefined || edit.checkOutLocationId !== undefined,
      )
    )
      updateAdjustment.mutate(
        {
          id: record.id,
          ...(scheduleId === 'MANUAL'
            ? {
                manualScheduleTimes: {
                  startTime: manualScheduleTimes.startTime,
                  endTime: manualScheduleTimes.endTime,
                  ...(manualScheduleTimes.secondStartTime && manualScheduleTimes.secondEndTime
                    ? {
                        secondStartTime: manualScheduleTimes.secondStartTime,
                        secondEndTime: manualScheduleTimes.secondEndTime,
                      }
                    : {}),
                },
              }
            : scheduleId
              ? { workScheduleId: scheduleId }
              : {}),
          ...(latePenalty ? { latePenalty: moneyValue(latePenalty) } : {}),
          ...(latePenaltyWaived !== (record.latePenaltyWaived ?? false)
            ? { latePenaltyWaived }
            : {}),
          ...(reward ? { reward: moneyValue(reward) } : {}),
        },
        {
          onSuccess: (updated) => {
            setRecord((current) =>
              current
                ? {
                    ...current,
                    ...updated,
                    ...(latePenaltyWaived ? { lateMinutes: 0, latePenalty: 0 } : {}),
                  }
                : current,
            );
            onUpdated?.();
          },
        },
      );
    if (canEditDirectTime) {
      Object.entries(sessionEdits).forEach(([sessionId, edit]) =>
        updateSession.mutate(
          buildUpdateAttendanceSessionPayload(record.id, sessionId, record.workDate, edit),
          {
            onSuccess: (updated) => {
              setRecord((current) =>
                current
                  ? applyUpdatedSessionToRecord(current, sessionId, updated, eligibleLocations)
                  : current,
              );
              onUpdated?.();
            },
          },
        ),
      );
      if (newSession?.checkInAt)
        createSession.mutate(
          {
            attendanceId: record.id,
            checkInAt: attendanceDateTimeToIso(record.workDate, newSession.checkInAt),
            ...(newSession.checkOutAt
              ? {
                  checkOutAt: attendanceDateTimeToIso(record.workDate, newSession.checkOutAt),
                }
              : {}),
            ...(newSession.checkInLocationId
              ? { checkInLocationId: newSession.checkInLocationId }
              : {}),
            ...(newSession.checkOutLocationId
              ? { checkOutLocationId: newSession.checkOutLocationId }
              : {}),
          },
          {
            onSuccess: (created) => {
              setRecord((current) =>
                current
                  ? {
                      ...current,
                      sessions: [
                        ...(current.sessions ?? []),
                        {
                          ...created,
                          checkInLocation:
                            eligibleLocations?.find(
                              (location) => location.id === created.checkInLocationId,
                            )?.branchName ?? null,
                          checkOutLocation:
                            eligibleLocations?.find(
                              (location) => location.id === created.checkOutLocationId,
                            )?.branchName ?? null,
                          attendanceBranchName:
                            [
                              ...new Set(
                                [
                                  eligibleLocations?.find(
                                    (location) => location.id === created.checkInLocationId,
                                  )?.branchName,
                                  eligibleLocations?.find(
                                    (location) => location.id === created.checkOutLocationId,
                                  )?.branchName,
                                ].filter((name): name is string => Boolean(name)),
                              ),
                            ].join(', ') || null,
                        },
                      ],
                    }
                  : current,
              );
              onUpdated?.();
            },
          },
        );
    }
    cancelEdit();
  };
  const existingSessionCount = record?.sessions?.length ?? 0;
  const viewSessionsGridClass =
    existingSessionCount >= 2
      ? 'grid grid-cols-1 gap-4 sm:grid-cols-2 items-stretch'
      : 'grid grid-cols-1 gap-4';
  const editSessionsGridClass =
    existingSessionCount + (newSession ? 1 : 0) >= 2
      ? 'grid grid-cols-1 gap-4 sm:grid-cols-2 items-stretch'
      : 'grid grid-cols-1 gap-4';
  if (manageMode && record)
    return (
      <>
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && editingRecord) return;
            onOpenChange(open);
          }}
        >
          <DialogContent className="top-1/2 max-h-[90vh] max-w-4xl -translate-y-1/2 overflow-y-auto p-6">
            <DialogTitle className="text-xl font-bold">
              {record.employee.fullName} · Chấm công ngày {dateOf(record.workDate)}
            </DialogTitle>
            <div className="mt-5 space-y-4">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl border border-border bg-canvas/50 p-4 text-sm sm:grid-cols-4">
                <div>
                  <dt className="font-bold text-ink-muted">Trạng thái</dt>
                  <dd className="mt-1">
                    <AttendanceStatusBadges
                      status={record.effective?.status ?? record.status}
                      isWrongShift={record.effective?.isWrongShift ?? record.isWrongShift}
                      isForgotCheckout={
                        record.effective?.isForgotCheckout ?? record.isForgotCheckout
                      }
                      statusFlags={record.effective?.statusFlags ?? record.statusFlags}
                    />
                  </dd>
                </div>
                <div>
                  <dt className="font-bold text-ink-muted">Phê duyệt</dt>
                  <dd className="mt-1">
                    <ApprovalStatus status={record.approvalDisplayStatus} />
                  </dd>
                </div>
                <div>
                  <dt className="font-bold text-ink-muted">Tổng giờ</dt>
                  <dd className="mt-1 font-medium">{duration(record.totalMinutes)}</dd>
                </div>
                <div>
                  <dt className="font-bold text-ink-muted">Độ khớp mặt</dt>
                  <dd className="mt-1 font-medium">
                    {record.matchScore != null ? `${Math.round(record.matchScore * 100)}%` : '—'}
                  </dd>
                </div>
              </dl>
              <section className="rounded-xl border border-border bg-canvas/40 p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-bold text-ink">
                    {editingRecord
                      ? canEditDirectTime
                        ? 'Chỉnh sửa chấm công thực tế'
                        : 'Điều chỉnh ca làm & phạt/thưởng'
                      : 'Chấm công thực tế'}
                  </h3>
                  {editingRecord ? (
                    <div className="flex shrink-0 items-center gap-2">
                      <Button type="button" size="sm" variant="secondary" onClick={cancelEdit}>
                        Hủy
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={
                          updateAdjustment.isPending ||
                          updateSession.isPending ||
                          createSession.isPending ||
                          (canEditDirectTime &&
                            Object.values(sessionEdits).some(
                              (edit) =>
                                (edit.checkInAt !== undefined &&
                                  !isValidTimeInput(edit.checkInAt)) ||
                                (edit.checkOutAt !== undefined &&
                                  edit.checkOutAt !== '' &&
                                  !isValidTimeInput(edit.checkOutAt)),
                            )) ||
                          (canEditDirectTime &&
                            Boolean(newSession) &&
                            (!isValidTimeInput(newSession?.checkInAt ?? '') ||
                              (Boolean(newSession?.checkOutAt) &&
                                !isValidTimeInput(newSession?.checkOutAt ?? '')))) ||
                          (scheduleId === 'MANUAL' &&
                            (!manualScheduleTimes.startTime ||
                              !manualScheduleTimes.endTime ||
                              Boolean(manualScheduleTimes.secondStartTime) !==
                                Boolean(manualScheduleTimes.secondEndTime)))
                        }
                        onClick={saveRecord}
                      >
                        Lưu
                      </Button>
                    </div>
                  ) : canAdjustShift ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        if (record.manualScheduleTimes) {
                          setScheduleId('MANUAL');
                          setManualScheduleTimes({
                            startTime: record.manualScheduleTimes.startTime,
                            endTime: record.manualScheduleTimes.endTime,
                            secondStartTime: record.manualScheduleTimes.secondStartTime ?? '',
                            secondEndTime: record.manualScheduleTimes.secondEndTime ?? '',
                          });
                        }
                        setEditingRecord(true);
                      }}
                    >
                      <Pencil />
                      {canEditDirectTime ? 'Sửa' : 'Đổi ca / Điều chỉnh'}
                    </Button>
                  ) : null}
                </div>
                {!editingRecord ? (
                  <div className="mt-4 space-y-4">
                    <div className="grid gap-4 sm:grid-cols-4">
                      <div className="text-sm font-medium">
                        <span className="block">Ca làm</span>
                        <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink-muted">
                          {record.manualWorkScheduleName ?? record.workScheduleName ?? 'Chưa có ca'}
                        </div>
                      </div>
                      <div className="text-sm font-medium">
                        <span className="block">Đi muộn</span>
                        <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink-muted">
                          {record.lateMinutes ?? 0} phút
                        </div>
                      </div>
                      <div className="text-sm font-medium">
                        <span className="block">Phạt (đ)</span>
                        <div className="mt-1 flex h-12 items-center justify-end rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink-muted">
                          {record.latePenalty == null ? '0đ' : formatMoney(record.latePenalty)}
                        </div>
                      </div>
                      <div className="text-sm font-medium">
                        <span className="block">Thưởng (đ)</span>
                        <div className="mt-1 flex h-12 items-center justify-end rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink-muted">
                          {record.manualReward == null ? '0đ' : formatMoney(record.manualReward)}
                        </div>
                      </div>
                    </div>
                    <div className={viewSessionsGridClass}>
                      {record.sessions?.map((session) => (
                        <div
                          key={session.id}
                          className="flex h-full min-w-0 flex-col rounded-xl border border-border p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="truncate text-lg font-semibold">
                              Ca {session.sequence}
                              {session.attendanceBranchName
                                ? ` · ${session.attendanceBranchName}`
                                : ''}
                            </p>
                            <SessionSourceTag source={session.source} />
                          </div>
                          <div className="mt-4 grid grid-cols-2 gap-3">
                            <div className="min-w-0 text-sm text-ink-muted">
                              <span className="block">Giờ vào</span>
                              <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base tabular-nums text-ink">
                                {timeInputOf(session.checkInAt) || '--:--:--'}
                              </div>
                            </div>
                            <div className="min-w-0 text-sm text-ink-muted">
                              <span className="block">Giờ ra</span>
                              <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base tabular-nums text-ink">
                                {timeInputOf(session.checkOutAt) || '--:--:--'}
                              </div>
                            </div>
                          </div>
                          {session.checkInPhoto || session.checkOutPhoto ? (
                            <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border/70 pt-3">
                              {session.checkInPhoto ? (
                                <div className="flex items-center gap-2 text-xs text-ink-muted">
                                  <AuditThumbnail
                                    src={session.checkInPhoto}
                                    alt={`Ảnh vào ca ${session.sequence}`}
                                    attendanceId={record.id}
                                    employeeId={record.employee.id}
                                    workDate={record.workDate}
                                    sequence={session.sequence}
                                    photoType="checkIn"
                                  />
                                  <span>Ảnh vào</span>
                                </div>
                              ) : null}
                              {session.checkOutPhoto ? (
                                <div className="flex items-center gap-2 text-xs text-ink-muted">
                                  <AuditThumbnail
                                    src={session.checkOutPhoto}
                                    alt={`Ảnh ra ca ${session.sequence}`}
                                    attendanceId={record.id}
                                    employeeId={record.employee.id}
                                    workDate={record.workDate}
                                    sequence={session.sequence}
                                    photoType="checkOut"
                                  />
                                  <span>Ảnh ra</span>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 space-y-4">
                    <div className="grid gap-4 sm:grid-cols-4">
                      <label className="text-sm font-medium">
                        Ca làm
                        <Select
                          className="mt-1 h-12 rounded-xl px-3 text-base"
                          value={scheduleId}
                          onChange={(event) => setScheduleId(event.target.value)}
                        >
                          <option value="">
                            Giữ ca hiện tại
                            {record.workScheduleName ? ` (${record.workScheduleName})` : ''}
                          </option>
                          <option value="MANUAL">Thủ công</option>
                          {schedules?.map((schedule) => (
                            <option key={schedule.id} value={schedule.id}>
                              {schedule.name} · {schedule.startTime}–{schedule.endTime}
                            </option>
                          ))}
                        </Select>
                      </label>
                      <div className="text-sm font-medium">
                        <span className="block">Đi muộn</span>
                        <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink-muted">
                          {record.lateMinutes ?? 0} phút
                        </div>
                      </div>
                      <label className="text-sm font-medium">
                        Phạt (đ)
                        <MoneyInput
                          className="mt-1 h-12 rounded-xl px-3 text-right text-base"
                          placeholder={formatMoney(record.latePenalty)}
                          value={latePenalty}
                          onValueChange={setLatePenalty}
                        />
                      </label>
                      <label className="text-sm font-medium">
                        Thưởng (đ)
                        <MoneyInput
                          className="mt-1 h-12 rounded-xl px-3 text-right text-base"
                          placeholder={formatMoney(record.manualReward)}
                          value={reward}
                          onValueChange={setReward}
                        />
                      </label>
                      {scheduleId === 'MANUAL' ? (
                        <div className="grid gap-2 sm:col-span-4 sm:grid-cols-4">
                          {(
                            [
                              ['startTime', 'Giờ bắt đầu ca 1'],
                              ['endTime', 'Giờ kết thúc ca 1'],
                              ['secondStartTime', 'Giờ bắt đầu ca 2'],
                              ['secondEndTime', 'Giờ kết thúc ca 2'],
                            ] as const
                          ).map(([key, label]) => (
                            <label key={key} className="text-sm font-medium">
                              {label}
                              <TimeInput
                                aria-label={label}
                                showSeconds={false}
                                className="mt-1"
                                required
                                value={manualScheduleTimes[key]}
                                onChange={(nextValue) =>
                                  setManualScheduleTimes((current) => ({
                                    ...current,
                                    [key]: nextValue,
                                  }))
                                }
                              />
                            </label>
                          ))}
                        </div>
                      ) : null}{' '}
                      {hasApprovedLateArrival ? (
                        <label className="flex items-center gap-2 text-sm font-medium sm:col-span-4">
                          <input
                            type="checkbox"
                            checked={latePenaltyWaived}
                            onChange={(event) => setLatePenaltyWaived(event.target.checked)}
                          />
                          Miễn đi muộn theo đơn đã duyệt
                        </label>
                      ) : null}{' '}
                    </div>
                    {canEditDirectTime ? (
                      <>
                        <div className={editSessionsGridClass}>
                          {record.sessions?.map((session) => (
                            <div
                              key={session.id}
                              className="flex h-full min-w-0 flex-col rounded-xl border border-border p-4"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                  <p className="shrink-0 text-lg font-semibold">
                                    Ca {session.sequence}
                                  </p>
                                  <Select
                                    aria-label={`Chi nhánh ca ${session.sequence}`}
                                    className="h-10 min-w-0 flex-1 rounded-xl px-3 text-base text-ink"
                                    value={
                                      sessionEdits[session.id]?.checkInLocationId ??
                                      session.checkInLocationId ??
                                      session.checkOutLocationId ??
                                      ''
                                    }
                                    onChange={(event) =>
                                      setSessionEdits((current) => ({
                                        ...current,
                                        [session.id]: {
                                          ...current[session.id],
                                          checkInLocationId: event.target.value,
                                          checkOutLocationId: event.target.value,
                                        },
                                      }))
                                    }
                                  >
                                    <option value="">Chưa định vị</option>
                                    {eligibleLocations?.map((location) => (
                                      <option key={location.id} value={location.id}>
                                        {location.branchName}
                                      </option>
                                    ))}
                                  </Select>
                                </div>
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="size-8 shrink-0 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                  aria-label={`Xóa ca ${session.sequence}`}
                                  title={`Xóa ca ${session.sequence}`}
                                  disabled={deleteSession.isPending}
                                  onClick={() =>
                                    setDeleteSessionId({
                                      id: session.id,
                                      sequence: session.sequence,
                                    })
                                  }
                                >
                                  <Trash2 className="size-4" />
                                </Button>
                              </div>
                              <div className="mt-4 grid grid-cols-2 gap-3">
                                <div className="min-w-0">
                                  <label
                                    htmlFor={`manage-session-${session.id}-in`}
                                    className="block text-sm text-ink-muted"
                                  >
                                    Giờ vào
                                  </label>
                                  <TimeInput
                                    id={`manage-session-${session.id}-in`}
                                    className="mt-1 h-12 rounded-xl px-2.5 text-base text-ink"
                                    showSeconds
                                    aria-label={`Giờ vào ca ${session.sequence} (HH:mm:ss)`}
                                    value={
                                      sessionEdits[session.id]?.checkInAt ??
                                      timeInputOf(session.checkInAt)
                                    }
                                    onChange={(nextValue) =>
                                      setSessionEdits((current) => ({
                                        ...current,
                                        [session.id]: {
                                          ...current[session.id],
                                          checkInAt: nextValue,
                                        },
                                      }))
                                    }
                                  />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center justify-between gap-1">
                                    <label
                                      htmlFor={`manage-session-${session.id}-out`}
                                      className="block text-sm text-ink-muted"
                                    >
                                      Giờ ra
                                    </label>
                                    {(sessionEdits[session.id]?.checkOutAt ??
                                    timeInputOf(session.checkOutAt)) ? (
                                      <button
                                        type="button"
                                        aria-label={`Xóa giờ ra ca ${session.sequence}`}
                                        title={`Xóa giờ ra ca ${session.sequence}`}
                                        data-clear-checkout-session={session.id}
                                        onClick={() =>
                                          setSessionEdits((current) => ({
                                            ...current,
                                            [session.id]: {
                                              ...current[session.id],
                                              checkOutAt: '',
                                            },
                                          }))
                                        }
                                        className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-medium text-ink-muted transition-colors hover:bg-rose-50 hover:text-rose-600"
                                      >
                                        <X className="size-3" aria-hidden="true" />
                                        <span>Xóa</span>
                                      </button>
                                    ) : null}
                                  </div>
                                  <TimeInput
                                    id={`manage-session-${session.id}-out`}
                                    className="mt-1 h-12 rounded-xl px-2.5 text-base text-ink"
                                    showSeconds
                                    aria-label={`Giờ ra ca ${session.sequence} (HH:mm:ss)`}
                                    value={
                                      sessionEdits[session.id]?.checkOutAt ??
                                      timeInputOf(session.checkOutAt)
                                    }
                                    onChange={(nextValue) =>
                                      setSessionEdits((current) => ({
                                        ...current,
                                        [session.id]: {
                                          ...current[session.id],
                                          checkOutAt: nextValue,
                                        },
                                      }))
                                    }
                                  />
                                </div>
                              </div>
                            </div>
                          ))}
                          {newSession ? (
                            <div className="flex h-full min-w-0 flex-col rounded-xl border border-dashed border-accent-purple p-4">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                  <p className="shrink-0 text-lg font-semibold">
                                    Ca {(record.sessions?.length ?? 0) + 1}
                                  </p>
                                  <Select
                                    aria-label={`Chi nhánh ca ${(record.sessions?.length ?? 0) + 1}`}
                                    className="h-10 min-w-0 flex-1 rounded-xl px-3 text-base text-ink"
                                    value={newSession.checkInLocationId}
                                    onChange={(event) =>
                                      setNewSession((current) =>
                                        current
                                          ? {
                                              ...current,
                                              checkInLocationId: event.target.value,
                                              checkOutLocationId: event.target.value,
                                            }
                                          : current,
                                      )
                                    }
                                  >
                                    <option value="">Chưa định vị</option>
                                    {eligibleLocations?.map((location) => (
                                      <option key={location.id} value={location.id}>
                                        {location.branchName}
                                      </option>
                                    ))}
                                  </Select>
                                </div>
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="size-8 shrink-0 text-ink-muted hover:bg-canvas hover:text-ink"
                                  aria-label="Hủy thêm ca"
                                  title="Hủy thêm ca"
                                  onClick={() => setNewSession(null)}
                                >
                                  <X className="size-4" />
                                </Button>
                              </div>
                              <div className="mt-4 grid grid-cols-2 gap-3">
                                <div className="min-w-0">
                                  <label
                                    htmlFor="new-session-check-in"
                                    className="block text-sm text-ink-muted"
                                  >
                                    Giờ vào
                                  </label>
                                  <TimeInput
                                    id="new-session-check-in"
                                    className="mt-1 h-12 rounded-xl px-2.5 text-base text-ink"
                                    showSeconds
                                    aria-label="Giờ vào ca mới (HH:mm:ss)"
                                    value={newSession.checkInAt}
                                    onChange={(nextValue) =>
                                      setNewSession((current) =>
                                        current
                                          ? {
                                              ...current,
                                              checkInAt: nextValue,
                                            }
                                          : current,
                                      )
                                    }
                                  />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center justify-between gap-1">
                                    <label
                                      htmlFor="new-session-check-out"
                                      className="block text-sm text-ink-muted"
                                    >
                                      Giờ ra
                                    </label>
                                    {newSession.checkOutAt ? (
                                      <button
                                        type="button"
                                        aria-label="Xóa giờ ra ca mới"
                                        title="Xóa giờ ra ca mới"
                                        onClick={() =>
                                          setNewSession((current) =>
                                            current ? { ...current, checkOutAt: '' } : current,
                                          )
                                        }
                                        className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-medium text-ink-muted transition-colors hover:bg-rose-50 hover:text-rose-600"
                                      >
                                        <X className="size-3" aria-hidden="true" />
                                        <span>Xóa</span>
                                      </button>
                                    ) : null}
                                  </div>
                                  <TimeInput
                                    id="new-session-check-out"
                                    className="mt-1 h-12 rounded-xl px-2.5 text-base text-ink"
                                    showSeconds
                                    aria-label="Giờ ra ca mới (HH:mm:ss)"
                                    value={newSession.checkOutAt}
                                    onChange={(nextValue) =>
                                      setNewSession((current) =>
                                        current
                                          ? {
                                              ...current,
                                              checkOutAt: nextValue,
                                            }
                                          : current,
                                      )
                                    }
                                  />
                                </div>
                              </div>
                            </div>
                          ) : null}
                        </div>
                        {(record.sessions?.length ?? 0) < 2 && !newSession ? (
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() =>
                              setNewSession({
                                checkInAt: '',
                                checkOutAt: '',
                                checkInLocationId: '',
                                checkOutLocationId: '',
                              })
                            }
                          >
                            Thêm ca
                          </Button>
                        ) : null}
                      </>
                    ) : (
                      <div className={viewSessionsGridClass}>
                        {record.sessions?.map((session) => (
                          <div
                            key={session.id}
                            className="flex h-full min-w-0 flex-col rounded-xl border border-border bg-canvas/30 p-4"
                          >
                            <p className="truncate text-base font-semibold">
                              Ca {session.sequence}
                              {session.attendanceBranchName
                                ? ` · ${session.attendanceBranchName}`
                                : ''}
                            </p>
                            <div className="mt-3 grid grid-cols-2 gap-3">
                              <div className="min-w-0 text-sm text-ink-muted">
                                <span className="block">Giờ vào</span>
                                <div className="mt-1 flex h-11 items-center rounded-xl border border-border bg-canvas/60 px-3 text-base tabular-nums text-ink-muted">
                                  {timeInputOf(session.checkInAt) || '--:--:--'}
                                </div>
                              </div>
                              <div className="min-w-0 text-sm text-ink-muted">
                                <span className="block">Giờ ra</span>
                                <div className="mt-1 flex h-11 items-center rounded-xl border border-border bg-canvas/60 px-3 text-base tabular-nums text-ink-muted">
                                  {timeInputOf(session.checkOutAt) || '--:--:--'}
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>
              <EffectiveOverlaySummaryBox record={record} />
              {canReviewAttendance && record.approvalStatus === 'PENDING' ? (
                <ApprovalItemsReviewer record={record} onDeleted={() => onOpenChange(false)} />
              ) : (
                <AttendanceApprovalSummary
                  record={record}
                  onDetails={() => setApprovalDetailOpen(true)}
                />
              )}
              {dayCorrections?.length ? (
                <section className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-sm">
                  <h3 className="font-bold text-amber-950">Đơn bù công</h3>
                  {dayCorrections.map((correction) => (
                    <div
                      key={correction.id}
                      className="flex items-center justify-between gap-3 rounded-lg bg-white/80 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{correction.reason}</p>
                        <p className="text-xs text-ink-muted">
                          {[
                            correction.proposedCheckIn
                              ? `Vào ${formatVnTime(correction.proposedCheckIn, { seconds: false })}`
                              : '',
                            correction.proposedCheckOut
                              ? `Ra ${formatVnTime(correction.proposedCheckOut, { seconds: false })}`
                              : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <StatusBadge status={correction.status} />
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setSelectedCorrection({
                              ...correction,
                              employee: correction.employee ?? record.employee,
                            })
                          }
                        >
                          Chi tiết
                        </Button>
                      </div>
                    </div>
                  ))}
                </section>
              ) : null}
            </div>
          </DialogContent>
        </Dialog>
        <ConfirmDeleteDialog
          open={Boolean(deleteSessionId)}
          title="Xóa ca chấm công"
          description={`Xóa toàn bộ dữ liệu chấm của ca ${deleteSessionId?.sequence ?? ''}?`}
          pending={deleteSession.isPending}
          onOpenChange={(open) => {
            if (!open) setDeleteSessionId(null);
          }}
          onConfirm={() => {
            if (!deleteSessionId) return;
            const removing = deleteSessionId;
            deleteSession.mutate(
              { attendanceId: record.id, sessionId: removing.id },
              {
                onSuccess: () => {
                  setRecord((current) =>
                    current
                      ? {
                          ...current,
                          sessions: current.sessions?.filter(
                            (session) => session.id !== removing.id,
                          ),
                        }
                      : current,
                  );
                  setSessionEdits((current) => {
                    const next = { ...current };
                    delete next[removing.id];
                    return next;
                  });
                  setDeleteSessionId(null);
                  onUpdated?.();
                },
              },
            );
          }}
        />
        <ApprovalRequestDialog
          open={approvalDetailOpen}
          onOpenChange={setApprovalDetailOpen}
          value={
            record?.approvalItems?.length || record?.approvalRequestNote
              ? ({
                  kind: 'ATTENDANCE',
                  request: record,
                } satisfies ApprovalRequest)
              : null
          }
        />
        <CorrectionRequestDialog
          open={Boolean(selectedCorrection)}
          onOpenChange={(open) => {
            if (!open) setSelectedCorrection(null);
          }}
          request={selectedCorrection}
        />
      </>
    );
  return (
    <>
      <Dialog
        open={Boolean(record)}
        onOpenChange={(open) => {
          if (!open && editingRecord) return;
          onOpenChange(open);
        }}
      >
        <DialogContent className="top-1/2 max-h-[90vh] max-w-4xl -translate-y-1/2 overflow-y-auto p-6">
          <DialogTitle className="text-xl font-bold">
            {record?.employee.fullName ? `${record.employee.fullName} · ` : ''}
            {reviewMode ? 'Phê duyệt chấm công ngày' : 'Chấm công ngày'}{' '}
            {record ? dateOf(record.workDate) : ''}
          </DialogTitle>
          {record ? (
            <div className="mt-5 space-y-4">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl border border-border bg-canvas/50 p-4 text-sm sm:grid-cols-4">
                <div>
                  <dt className="font-bold text-ink-muted">Trạng thái</dt>
                  <dd className="mt-1">
                    <AttendanceStatusBadges
                      status={record.effective?.status ?? record.status}
                      isWrongShift={record.effective?.isWrongShift ?? record.isWrongShift}
                      isForgotCheckout={
                        record.effective?.isForgotCheckout ?? record.isForgotCheckout
                      }
                      isRootedDevice={record.isRootedDevice}
                      statusFlags={record.effective?.statusFlags ?? record.statusFlags}
                    />
                  </dd>
                </div>
                <div>
                  <dt className="font-bold text-ink-muted">Phê duyệt</dt>
                  <dd className="mt-1">
                    <ApprovalStatus status={record.approvalDisplayStatus} />
                  </dd>
                </div>
                <div>
                  <dt className="font-bold text-ink-muted">Tổng giờ</dt>
                  <dd className="mt-1 font-medium">{duration(record.totalMinutes)}</dd>
                </div>
              </dl>
              {record.isRootedDevice ? (
                <div
                  role="status"
                  data-rooted-device-warning
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
                >
                  <span className="inline-flex items-center gap-2 font-medium">
                    <ShieldAlert className="size-4 shrink-0 text-amber-700" aria-hidden="true" />
                    <span>Cảnh báo: Thiết bị chấm công có dấu hiệu đã Root</span>
                  </span>
                  {record.rootSignals?.length ? (
                    <span className="text-xs text-amber-800">
                      Dấu hiệu: {record.rootSignals.join(', ')}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {record.isForgotCheckout && onRequestCorrection ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
                >
                  <span className="font-medium">Quên checkout — thiếu giờ ra</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="bg-white text-red-700 hover:bg-red-100"
                    onClick={() => onRequestCorrection(record)}
                  >
                    <FilePenLine className="size-4" /> Xin duyệt sửa giờ
                  </Button>
                </div>
              ) : null}
              <section className="rounded-xl border border-border bg-canvas/40 p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-bold text-ink">Chấm công thực tế</h3>
                  {canManageAttendance ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        if (editingRecord) {
                          cancelEdit();
                          return;
                        }
                        if (record.manualScheduleTimes) {
                          setScheduleId('MANUAL');
                          setManualScheduleTimes({
                            startTime: record.manualScheduleTimes.startTime,
                            endTime: record.manualScheduleTimes.endTime,
                            secondStartTime: record.manualScheduleTimes.secondStartTime ?? '',
                            secondEndTime: record.manualScheduleTimes.secondEndTime ?? '',
                          });
                        }
                        setEditingRecord(true);
                      }}
                    >
                      <Pencil />
                      {editingRecord ? 'Đóng' : 'Sửa'}
                    </Button>
                  ) : null}
                </div>
                <div className="mt-4 space-y-4">
                  <div className="grid gap-4 sm:grid-cols-4">
                    <div className="text-sm font-medium">
                      <span className="block">Ca làm</span>
                      <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink-muted">
                        {record.manualWorkScheduleName ?? record.workScheduleName ?? 'Chưa có ca'}
                      </div>
                    </div>
                    <div className="text-sm font-medium">
                      <span className="block">Đi muộn</span>
                      <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink-muted">
                        {record.lateMinutes ?? 0} phút
                      </div>
                    </div>
                    <div className="text-sm font-medium">
                      <span className="block">Phạt (đ)</span>
                      <div className="mt-1 flex h-12 items-center justify-end rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink-muted">
                        {record.latePenalty == null ? '0đ' : formatMoney(record.latePenalty)}
                      </div>
                    </div>
                    <div className="text-sm font-medium">
                      <span className="block">Thưởng (đ)</span>
                      <div className="mt-1 flex h-12 items-center justify-end rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink-muted">
                        {record.manualReward == null ? '0đ' : formatMoney(record.manualReward)}
                      </div>
                    </div>
                  </div>
                  <div className={viewSessionsGridClass}>
                    {record.sessions?.map((session) => {
                      const branchName =
                        eligibleLocations?.find(
                          (location) =>
                            location.id ===
                            (sessionEdits[session.id]?.checkInLocationId ??
                              session.checkInLocationId ??
                              session.checkOutLocationId),
                        )?.branchName ?? session.attendanceBranchName;
                      return (
                        <div
                          key={session.id}
                          className="flex h-full min-w-0 flex-col rounded-xl border border-border p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="truncate text-lg font-semibold">
                              Ca {session.sequence}
                              {branchName ? ` · ${branchName}` : ''}
                            </p>
                            <SessionSourceTag source={session.source} />
                          </div>
                          <div className="mt-4 grid grid-cols-2 gap-3">
                            <div className="min-w-0 text-sm text-ink-muted">
                              <span className="block">Giờ vào</span>
                              <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base tabular-nums text-ink">
                                {timeInputOf(session.checkInAt) || '--:--:--'}
                              </div>
                            </div>
                            <div className="min-w-0 text-sm text-ink-muted">
                              <span className="block">Giờ ra</span>
                              <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base tabular-nums text-ink">
                                {timeInputOf(session.checkOutAt) || '--:--:--'}
                              </div>
                            </div>
                          </div>
                          {session.checkInPhoto || session.checkOutPhoto ? (
                            <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border/70 pt-3">
                              {session.checkInPhoto ? (
                                <div className="flex items-center gap-2 text-xs text-ink-muted">
                                  <AuditThumbnail
                                    src={session.checkInPhoto}
                                    alt={`Ảnh vào ca ${session.sequence}`}
                                    attendanceId={record.id}
                                    employeeId={record.employee.id}
                                    workDate={record.workDate}
                                    sequence={session.sequence}
                                    photoType="checkIn"
                                  />
                                  <span>Ảnh vào</span>
                                </div>
                              ) : null}
                              {session.checkOutPhoto ? (
                                <div className="flex items-center gap-2 text-xs text-ink-muted">
                                  <AuditThumbnail
                                    src={session.checkOutPhoto}
                                    alt={`Ảnh ra ca ${session.sequence}`}
                                    attendanceId={record.id}
                                    employeeId={record.employee.id}
                                    workDate={record.workDate}
                                    sequence={session.sequence}
                                    photoType="checkOut"
                                  />
                                  <span>Ảnh ra</span>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
              <EffectiveOverlaySummaryBox record={record} />
              {canManageAttendance && editingRecord ? (
                <section className="rounded-xl border border-border bg-canvas/40 p-4">
                  <div className="hidden">
                    <h3 className="font-bold text-ink">Chỉnh sửa bản ghi chấm công</h3>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => setEditingRecord((value) => !value)}
                    >
                      <Pencil />
                      {editingRecord ? 'Đóng' : 'Sửa'}
                    </Button>
                  </div>
                  {editingRecord ? (
                    <div className="mt-4 space-y-4">
                      <div className="grid gap-4 sm:grid-cols-4">
                        <label className="text-sm font-medium">
                          Ca làm
                          <Select
                            className="mt-1 h-12 rounded-xl px-3 text-base"
                            value={scheduleId}
                            onChange={(event) => setScheduleId(event.target.value)}
                          >
                            <option value="">
                              Giữ ca hiện tại
                              {record.workScheduleName ? ` (${record.workScheduleName})` : ''}
                            </option>
                            {schedules?.map((schedule) => (
                              <option key={schedule.id} value={schedule.id}>
                                {schedule.name} · {schedule.startTime}–{schedule.endTime}
                              </option>
                            ))}
                          </Select>
                        </label>
                        <div className="text-sm font-medium">
                          <span className="block">Đi muộn</span>
                          <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink-muted">
                            {record.lateMinutes ?? 0} phút
                          </div>
                        </div>
                        <label className="text-sm font-medium">
                          Phạt (đ)
                          <MoneyInput
                            className="mt-1 h-12 rounded-xl px-3 text-right text-base"
                            placeholder={formatMoney(record.latePenalty)}
                            value={latePenalty}
                            onValueChange={setLatePenalty}
                          />
                        </label>
                        <label className="text-sm font-medium">
                          Thưởng (đ)
                          <MoneyInput
                            className="mt-1 h-12 rounded-xl px-3 text-right text-base"
                            placeholder={formatMoney(record.manualReward)}
                            value={reward}
                            onValueChange={setReward}
                          />
                        </label>
                      </div>
                      <div className={editSessionsGridClass}>
                        {record.sessions?.map((session) => (
                          <div
                            key={session.id}
                            className="flex h-full min-w-0 flex-col rounded-xl border border-border p-4"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                <p className="shrink-0 text-lg font-semibold">
                                  Ca {session.sequence}
                                </p>
                                <Select
                                  aria-label={`Chi nhánh ca ${session.sequence}`}
                                  className="h-10 min-w-0 flex-1 rounded-xl px-3 text-base text-ink"
                                  value={
                                    sessionEdits[session.id]?.checkInLocationId ??
                                    session.checkInLocationId ??
                                    session.checkOutLocationId ??
                                    ''
                                  }
                                  onChange={(event) =>
                                    setSessionEdits((current) => ({
                                      ...current,
                                      [session.id]: {
                                        ...current[session.id],
                                        checkInLocationId: event.target.value,
                                        checkOutLocationId: event.target.value,
                                      },
                                    }))
                                  }
                                >
                                  <option value="">Chưa định vị</option>
                                  {eligibleLocations?.map((location) => (
                                    <option key={location.id} value={location.id}>
                                      {location.branchName}
                                    </option>
                                  ))}
                                </Select>
                              </div>
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="hidden size-8 shrink-0 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                aria-label={`Xóa ca ${session.sequence}`}
                                title={`Xóa ca ${session.sequence}`}
                                disabled={deleteSession.isPending}
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `Xóa toàn bộ dữ liệu chấm của ca ${session.sequence}?`,
                                    )
                                  )
                                    deleteSession.mutate(
                                      {
                                        attendanceId: record.id,
                                        sessionId: session.id,
                                      },
                                      { onSuccess: () => onOpenChange(false) },
                                    );
                                }}
                              >
                                <Trash2 className="size-4" />
                              </Button>
                            </div>
                            <div className="mt-4 grid grid-cols-2 gap-3">
                              <div className="min-w-0">
                                <label
                                  htmlFor={`edit-session-${session.id}-in`}
                                  className="block text-sm text-ink-muted"
                                >
                                  Giờ vào
                                </label>
                                <TimeInput
                                  id={`edit-session-${session.id}-in`}
                                  className="mt-1 h-12 rounded-xl px-2.5 text-base text-ink"
                                  showSeconds
                                  aria-label={`Giờ vào ca ${session.sequence} (HH:mm:ss)`}
                                  value={
                                    sessionEdits[session.id]?.checkInAt ??
                                    timeInputOf(session.checkInAt)
                                  }
                                  onChange={(nextValue) =>
                                    setSessionEdits((current) => ({
                                      ...current,
                                      [session.id]: {
                                        ...current[session.id],
                                        checkInAt: nextValue,
                                      },
                                    }))
                                  }
                                />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center justify-between gap-1">
                                  <label
                                    htmlFor={`edit-session-${session.id}-out`}
                                    className="block text-sm text-ink-muted"
                                  >
                                    Giờ ra
                                  </label>
                                  {(sessionEdits[session.id]?.checkOutAt ??
                                  timeInputOf(session.checkOutAt)) ? (
                                    <button
                                      type="button"
                                      aria-label={`Xóa giờ ra ca ${session.sequence}`}
                                      title={`Xóa giờ ra ca ${session.sequence}`}
                                      data-clear-checkout-session={session.id}
                                      onClick={() =>
                                        setSessionEdits((current) => ({
                                          ...current,
                                          [session.id]: {
                                            ...current[session.id],
                                            checkOutAt: '',
                                          },
                                        }))
                                      }
                                      className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-medium text-ink-muted transition-colors hover:bg-rose-50 hover:text-rose-600"
                                    >
                                      <X className="size-3" aria-hidden="true" />
                                      <span>Xóa</span>
                                    </button>
                                  ) : null}
                                </div>
                                <TimeInput
                                  id={`edit-session-${session.id}-out`}
                                  className="mt-1 h-12 rounded-xl px-2.5 text-base text-ink"
                                  showSeconds
                                  aria-label={`Giờ ra ca ${session.sequence} (HH:mm:ss)`}
                                  value={
                                    sessionEdits[session.id]?.checkOutAt ??
                                    timeInputOf(session.checkOutAt)
                                  }
                                  onChange={(nextValue) =>
                                    setSessionEdits((current) => ({
                                      ...current,
                                      [session.id]: {
                                        ...current[session.id],
                                        checkOutAt: nextValue,
                                      },
                                    }))
                                  }
                                />
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          disabled={
                            updateAdjustment.isPending ||
                            updateSession.isPending ||
                            Object.values(sessionEdits).some(
                              (edit) =>
                                (edit.checkInAt !== undefined &&
                                  !isValidTimeInput(edit.checkInAt)) ||
                                (edit.checkOutAt !== undefined &&
                                  edit.checkOutAt !== '' &&
                                  !isValidTimeInput(edit.checkOutAt)),
                            )
                          }
                          onClick={saveRecord}
                        >
                          Lưu
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </section>
              ) : null}
              {canReviewAttendance && record.approvalStatus === 'PENDING' ? (
                <ApprovalItemsReviewer record={record} onDeleted={() => onOpenChange(false)} />
              ) : (
                <AttendanceApprovalSummary
                  record={record}
                  onDetails={() => setApprovalDetailOpen(true)}
                />
              )}
              {dayCorrections?.length ? (
                <section className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-sm">
                  <h3 className="font-bold text-amber-950">Đơn bù công</h3>
                  {dayCorrections.map((correction) => (
                    <div
                      key={correction.id}
                      className="flex items-center justify-between gap-3 rounded-lg bg-white/80 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{correction.reason}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <StatusBadge status={correction.status} />
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setSelectedCorrection({
                              ...correction,
                              employee: correction.employee ?? record.employee,
                            })
                          }
                        >
                          Chi tiết
                        </Button>
                      </div>
                    </div>
                  ))}
                </section>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
      <ApprovalRequestDialog
        open={approvalDetailOpen}
        onOpenChange={setApprovalDetailOpen}
        value={
          record?.approvalItems?.length || record?.approvalRequestNote
            ? ({
                kind: 'ATTENDANCE',
                request: record,
              } satisfies ApprovalRequest)
            : null
        }
      />
      <CorrectionRequestDialog
        open={Boolean(selectedCorrection)}
        onOpenChange={(open) => {
          if (!open) setSelectedCorrection(null);
        }}
        request={selectedCorrection}
      />
    </>
  );
}
