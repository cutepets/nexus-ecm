'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarClock,
  Camera,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck2,
  Loader2,
  MapPin,
  MessageSquareText,
  Pencil,
  RotateCw,
  ShieldCheck,
  ZoomIn,
} from 'lucide-react';
import { resolveClientUrl } from '@/lib/api-client';
import { StatusBadge } from '@/components/shared/status-badge';
import { AttendanceStatusBadges } from '@/features/attendance/attendance-status-badges';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { formatCurrency, formatHours } from '@/lib/utils';
import { formatVnDate, formatVnDateTime, formatVnTime } from '@/lib/vn-time';
import {
  type TimesheetEntry,
  type TimesheetEntryDetailSession,
  useTimesheetEntryDetail,
} from './api';

const APPROVAL_TYPE_LABEL: Record<string, string> = {
  WRONG_SCHEDULE: 'Đổi / bổ sung ca',
  GPS_UNAVAILABLE: 'Lỗi GPS hoặc vị trí',
  GPS_PERMISSION_DENIED: 'Chưa cấp quyền GPS',
  OUTSIDE_GEOFENCE: 'Ngoài điểm chấm công',
  CAMERA_PERMISSION_DENIED: 'Chưa cấp quyền camera',
  FACE_UNRECOGNIZED: 'Lỗi nhận diện khuôn mặt',
  MISSED_PUNCH: 'Quên chấm công',
  LATE_ARRIVAL: 'Xin đi muộn (miễn phạt)',
  OVERTIME: 'Làm thêm giờ (OT)',
  OTHER: 'Lý do khác',
};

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

function formatProposedTime(value?: string | null): string {
  if (!value) return '';
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(value.trim())) {
    return value.trim().slice(0, 5);
  }
  return formatVnTime(value, { seconds: false }) || value;
}

function googleMapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lng}`)}`;
}

interface LightboxPhoto {
  src: string;
  label: string;
  caption?: string;
}

function PhotoThumbnail({
  src,
  label,
  caption,
  onPreview,
}: {
  src: string;
  label: string;
  caption?: string;
  onPreview: (photo: LightboxPhoto) => void;
}) {
  const resolvedSrc = resolveClientUrl(src);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [retryCount, setRetryCount] = useState(0);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const effectiveSrc =
    retryCount > 0 && !resolvedSrc.startsWith('data:')
      ? `${resolvedSrc}${resolvedSrc.includes('?') ? '&' : '?'}_r=${retryCount}`
      : resolvedSrc;

  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete) {
      setStatus(img.naturalWidth > 0 ? 'loaded' : 'error');
    } else {
      setStatus('loading');
    }
  }, [effectiveSrc]);

  if (status === 'error') {
    return (
      <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-rose-200 bg-rose-50/70 px-2 text-center text-xs text-rose-700">
        <Camera className="size-4" aria-hidden="true" />
        <span>Không tải được {label.toLowerCase()}</span>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
          onClick={() => {
            setStatus('loading');
            setRetryCount((c) => c + 1);
          }}
        >
          <RotateCw className="size-3" aria-hidden="true" />
          Thử lại
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onPreview({ src: resolvedSrc, label, caption })}
      className="group relative block w-full overflow-hidden rounded-xl border border-border bg-canvas text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-purple focus-visible:ring-offset-2"
      aria-label={`Phóng to ${label}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={imgRef}
        src={effectiveSrc}
        alt={label}
        loading="lazy"
        decoding="async"
        onLoad={() => setStatus('loaded')}
        onError={() => setStatus('error')}
        className={`aspect-[4/3] w-full object-cover transition-all duration-200 group-hover:scale-[1.03] ${
          status === 'loaded' ? 'opacity-100' : 'opacity-0'
        }`}
      />
      {status === 'loading' ? (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-canvas/85 text-xs text-ink-muted">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          <span>Đang tải…</span>
        </span>
      ) : null}
      <span className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-ink/70 px-2.5 py-1.5 text-xs font-medium text-white">
        <span className="truncate">{label}</span>
        <ZoomIn className="size-3.5 shrink-0" aria-hidden="true" />
      </span>
    </button>
  );
}

function GpsCoordinateRow({
  label,
  lat,
  lng,
  accuracyMeters,
  distanceMeters,
  locationName,
}: {
  label: string;
  lat?: number | null;
  lng?: number | null;
  accuracyMeters?: number | null;
  distanceMeters?: number | null;
  locationName?: string | null;
}) {
  const hasCoords = typeof lat === 'number' && typeof lng === 'number';
  if (!hasCoords && !locationName) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas/70 px-2.5 py-2 text-xs">
      <div className="flex min-w-0 items-start gap-1.5 text-ink">
        <MapPin className="mt-0.5 size-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
        <div className="min-w-0">
          <span className="font-medium">{label}: </span>
          {locationName ? <span>{locationName}</span> : null}
          {hasCoords ? (
            <span className="block font-mono text-[11px] text-ink-muted">
              {lat.toFixed(6)}, {lng.toFixed(6)}
              {typeof accuracyMeters === 'number' ? ` · ±${Math.round(accuracyMeters)}m` : ''}
              {typeof distanceMeters === 'number' ? ` · cách ${Math.round(distanceMeters)}m` : ''}
            </span>
          ) : null}
        </div>
      </div>
      {hasCoords ? (
        <a
          href={googleMapsUrl(lat, lng)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-ink transition-colors hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-purple"
        >
          Bản đồ
          <ExternalLink className="size-3" aria-hidden="true" />
        </a>
      ) : null}
    </div>
  );
}

function SessionCard({
  session,
  employeeName,
  onPreviewPhoto,
}: {
  session: TimesheetEntryDetailSession;
  employeeName: string;
  onPreviewPhoto: (photo: LightboxPhoto) => void;
}) {
  const checkInText = formatVnTime(session.checkInAt, { seconds: true }) || '—';
  const checkOutText = session.checkOutAt
    ? formatVnTime(session.checkOutAt, { seconds: true })
    : 'Chưa chấm ra';

  return (
    <div className="space-y-2.5 rounded-xl border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge tone="neutral">Phiên {session.sequence}</Badge>
          {session.source === 'ADMIN_EDIT' ? <Badge tone="purple">Quản lý sửa</Badge> : null}
          {!session.checkOutAt ? <Badge tone="amber">Thiếu giờ ra</Badge> : null}
          {(session.checkOutUpdateCount ?? 0) > 0 ? (
            <span className="text-xs text-ink-muted">
              Cập nhật ra {session.checkOutUpdateCount} lần
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5 text-sm font-semibold tabular-nums text-ink">
          <Clock className="size-3.5 text-ink-muted" aria-hidden="true" />
          <span>{checkInText}</span>
          <span className="text-ink-subtle">–</span>
          <span className={!session.checkOutAt ? 'text-amber-700' : ''}>{checkOutText}</span>
        </div>
      </div>

      <div className="space-y-1.5">
        <GpsCoordinateRow
          label="Vị trí vào"
          lat={session.checkInLat}
          lng={session.checkInLng}
          accuracyMeters={session.checkInAccuracyMeters}
          distanceMeters={session.checkInDistanceMeters}
          locationName={
            [session.checkInLocationDetail?.branchName, session.checkInLocationDetail?.name]
              .filter(Boolean)
              .filter((v, i, arr) => arr.indexOf(v) === i)
              .join(' · ') ||
            session.checkInLocation ||
            session.attendanceBranchName
          }
        />
        <GpsCoordinateRow
          label="Vị trí ra"
          lat={session.checkOutLat}
          lng={session.checkOutLng}
          accuracyMeters={session.checkOutAccuracyMeters}
          distanceMeters={session.checkOutDistanceMeters}
          locationName={
            [session.checkOutLocationDetail?.branchName, session.checkOutLocationDetail?.name]
              .filter(Boolean)
              .filter((v, i, arr) => arr.indexOf(v) === i)
              .join(' · ') || session.checkOutLocation
          }
        />
      </div>

      {session.checkInPhoto || session.checkOutPhoto ? (
        <div className="grid grid-cols-2 gap-2.5 pt-0.5">
          {session.checkInPhoto ? (
            <PhotoThumbnail
              src={session.checkInPhoto}
              label={`Ảnh vào · ${formatVnTime(session.checkInAt, { seconds: false })}`}
              caption={`${employeeName} · Phiên ${session.sequence} · Vào ${checkInText}`}
              onPreview={onPreviewPhoto}
            />
          ) : null}
          {session.checkOutPhoto ? (
            <PhotoThumbnail
              src={session.checkOutPhoto}
              label={`Ảnh ra · ${formatVnTime(session.checkOutAt, { seconds: false })}`}
              caption={`${employeeName} · Phiên ${session.sequence} · Ra ${checkOutText}`}
              onPreview={onPreviewPhoto}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export interface TimesheetEntryDetailDialogProps {
  entry: TimesheetEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canReadAttendance: boolean;
  canOpenApprovals: boolean;
  canUpdateAttendance?: boolean;
  canEditDirectTime?: boolean;
  editingAttendancePending?: boolean;
  onEditAttendance?: (target: {
    attendanceId?: string | null;
    employeeId: string;
    workDate: string;
  }) => void;
}

export function TimesheetEntryDetailDialog({
  entry,
  open,
  onOpenChange,
  canReadAttendance,
  canOpenApprovals,
  canUpdateAttendance = false,
  canEditDirectTime = false,
  editingAttendancePending = false,
  onEditAttendance,
}: TimesheetEntryDetailDialogProps) {
  const [lightboxPhoto, setLightboxPhoto] = useState<LightboxPhoto | null>(null);

  const detailQuery = useTimesheetEntryDetail(entry, {
    enabled: open && Boolean(entry),
    canReadAttendance,
  });

  const detail = detailQuery.data;
  const activeEntry = detail?.entry ?? entry;

  if (!activeEntry) return null;

  const latePenalty = toNumber(activeEntry.latePenalty);
  const missingPunchPenalty = toNumber(activeEntry.missingPunchPenalty);
  const totalPenalty = latePenalty + missingPunchPenalty;
  const manualReward = detail?.manualReward ?? 0;

  const actualCheckInRaw = detail?.actual?.checkInAt ?? detail?.checkInAt ?? null;
  const actualCheckOutRaw = detail?.actual?.checkOutAt ?? detail?.checkOutAt ?? null;
  const checkInDisplay = actualCheckInRaw
    ? formatVnTime(actualCheckInRaw, { seconds: false })
    : '—';
  const checkOutDisplay = actualCheckOutRaw
    ? formatVnTime(actualCheckOutRaw, { seconds: false })
    : '—';
  const effectiveLayer = detail?.effective ?? null;
  const appliedSources = detail?.appliedSources ?? [];
  const effectiveCheckInDisplay = effectiveLayer?.checkInAt
    ? formatVnTime(effectiveLayer.checkInAt, { seconds: false })
    : '—';
  const effectiveCheckOutDisplay = effectiveLayer?.checkOutAt
    ? formatVnTime(effectiveLayer.checkOutAt, { seconds: false })
    : '—';

  const scheduleSummary = (() => {
    const s = detail?.schedule;
    if (!s) return null;
    const segments: string[] = [];
    if (s.startTime && s.endTime) {
      segments.push(`${s.startTime}–${s.endTime}`);
    }
    if (s.secondStartTime && s.secondEndTime) {
      segments.push(`${s.secondStartTime}–${s.secondEndTime}`);
    }
    if (!segments.length && s.times?.length) {
      segments.push(...s.times);
    }
    return [s.name, segments.join(' · ')].filter(Boolean).join(' · ') || null;
  })();

  const notesList = [
    detail?.note ? { label: 'Ghi chú bảng công', text: detail.note } : null,
    detail?.latePenaltyWaiverNote
      ? { label: 'Miễn phạt đi muộn', text: detail.latePenaltyWaiverNote }
      : null,
    detail?.penaltyNote ? { label: 'Ghi chú phạt', text: detail.penaltyNote } : null,
    detail?.approvalRequestNote
      ? { label: 'Giải trình nhân viên', text: detail.approvalRequestNote }
      : null,
    detail?.approvalReviewNote ? { label: 'Ghi chú duyệt', text: detail.approvalReviewNote } : null,
    detail?.approvalCorrectionReason
      ? { label: 'Lý do chỉnh sửa', text: detail.approvalCorrectionReason }
      : null,
    detail?.geofenceReason ? { label: 'Ghi chú GPS / vị trí', text: detail.geofenceReason } : null,
  ].filter((item): item is { label: string; text: string } => Boolean(item));

  const effectiveApprovalStatus = detail?.approvalDisplayStatus ?? detail?.approvalStatus ?? null;

  const resolvedAttendanceId = detail?.attendanceId ?? activeEntry.attendanceId ?? null;

  const attendanceHref = resolvedAttendanceId
    ? `/dashboard/bang-cong?view=daily&attendanceId=${encodeURIComponent(resolvedAttendanceId)}`
    : '/dashboard/cham-cong';

  const canEditAttendanceRecord = Boolean(
    canUpdateAttendance &&
      onEditAttendance &&
      (resolvedAttendanceId || (activeEntry.employeeId && activeEntry.workDate)),
  );

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setLightboxPhoto(null);
          onOpenChange(nextOpen);
        }}
      >
        <DialogContent className="left-0 top-auto bottom-0 flex max-h-[92dvh] w-full max-w-none translate-x-0 translate-y-0 flex-col overflow-hidden rounded-b-none rounded-t-2xl p-0 sm:left-auto sm:right-0 sm:top-0 sm:bottom-0 sm:h-dvh sm:max-h-dvh sm:max-w-2xl sm:rounded-l-card sm:rounded-r-none">
          <div className="shrink-0 border-b border-border bg-card px-4 pb-3 pt-4 pr-14 sm:px-6 sm:py-4 sm:pr-14">
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle className="!text-lg sm:!text-xl">
                {activeEntry.employee.fullName}
              </DialogTitle>
              <Badge tone="neutral">{activeEntry.employee.employeeNo}</Badge>
              {detail?.departmentName ? (
                <Badge tone="neutral">{detail.departmentName}</Badge>
              ) : null}
            </div>
            <DialogDescription className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm">
              <span className="inline-flex items-center gap-1 font-medium text-ink">
                <CalendarClock className="size-3.5 text-ink-muted" aria-hidden="true" />
                {formatVnDate(activeEntry.workDate)}
              </span>
              {scheduleSummary ? <span>· {scheduleSummary}</span> : null}
              {detail?.attendanceBranchName ? <span>· {detail.attendanceBranchName}</span> : null}
            </DialogDescription>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {effectiveLayer?.status || detail?.attendanceStatus ? (
                <AttendanceStatusBadges
                  status={effectiveLayer?.status ?? detail?.attendanceStatus}
                  isWrongShift={effectiveLayer?.isWrongShift}
                  isForgotCheckout={effectiveLayer?.isForgotCheckout}
                  statusFlags={effectiveLayer?.statusFlags}
                />
              ) : null}
              {effectiveApprovalStatus ? <StatusBadge status={effectiveApprovalStatus} /> : null}
              {effectiveLayer?.hasApprovedOverlay
                ? appliedSources.map((src) => (
                    <Badge key={`${src.source}-${src.requestId}-${src.domain}`} tone="mint">
                      {src.label}
                    </Badge>
                  ))
                : null}
              {activeEntry.missingPunch ? <Badge tone="amber">Thiếu chấm</Badge> : null}
              {detail?.latePenaltyWaived || effectiveLayer?.latePenaltyWaived ? (
                <Badge tone="mint">Miễn phạt đi muộn</Badge>
              ) : null}
              {effectiveLayer?.earlyLeavePenaltyWaived ? (
                <Badge tone="mint">Miễn phạt về sớm</Badge>
              ) : null}
              {detail?.missingPunchPenaltyWaived ? (
                <Badge tone="mint">Miễn phạt quên chấm</Badge>
              ) : null}
              {typeof detail?.matchScore === 'number' ? (
                <Badge tone="cyan">Khớp mặt {Math.round(detail.matchScore * 100)}%</Badge>
              ) : null}
            </div>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
            <section aria-label="Tổng hợp công và phạt">
              <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <div className="rounded-xl border border-border bg-canvas/50 p-3">
                  <dt className="text-xs text-ink-muted">Giờ thực tế</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">
                    {checkInDisplay} – {checkOutDisplay}
                  </dd>
                  {effectiveLayer?.hasApprovedOverlay ? (
                    <div className="mt-1 text-[11px] font-medium tabular-nums text-emerald-700">
                      Hiệu lực: {effectiveCheckInDisplay} – {effectiveCheckOutDisplay}
                    </div>
                  ) : null}
                </div>
                <div className="rounded-xl border border-border bg-canvas/50 p-3">
                  <dt className="text-xs text-ink-muted">Ca chuẩn / Giờ công</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">
                    {formatHours(activeEntry.scheduledMinutes, { unit: 'minutes' })} /{' '}
                    {formatHours(activeEntry.roundedWorkMinutes, { unit: 'minutes' })}
                  </dd>
                  {activeEntry.workedMinutes !== activeEntry.roundedWorkMinutes ? (
                    <span className="text-[11px] text-ink-muted">
                      Thực tế {formatHours(activeEntry.workedMinutes, { unit: 'minutes' })}
                    </span>
                  ) : null}
                </div>
                <div className="rounded-xl border border-border bg-canvas/50 p-3">
                  <dt className="text-xs text-ink-muted">Công ghi nhận</dt>
                  <dd className="mt-1 text-base font-bold tabular-nums text-ink">
                    {formatUnits(activeEntry.workUnits)}
                  </dd>
                </div>
                <div className="rounded-xl border border-border bg-canvas/50 p-3">
                  <dt className="text-xs text-ink-muted">Muộn / Sớm</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">
                    {activeEntry.lateMinutes > 0 ? `Muộn ${activeEntry.lateMinutes}p` : 'Đúng giờ'}
                    {activeEntry.earlyLeaveMinutes > 0
                      ? ` · Sớm ${activeEntry.earlyLeaveMinutes}p`
                      : ''}
                  </dd>
                </div>
                <div className="rounded-xl border border-border bg-canvas/50 p-3">
                  <dt className="text-xs text-ink-muted">Tăng ca (OT)</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">
                    {activeEntry.overtimeApprovedMinutes > 0
                      ? `${activeEntry.overtimeApprovedMinutes}p duyệt`
                      : '0p duyệt'}
                  </dd>
                  {activeEntry.overtimeMinutes > 0 ? (
                    <span className="text-[11px] text-ink-muted">
                      Thực tế {activeEntry.overtimeMinutes}p
                    </span>
                  ) : null}
                </div>
                <div className="rounded-xl border border-border bg-canvas/50 p-3">
                  <dt className="text-xs text-ink-muted">Quên chấm</dt>
                  <dd className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-ink">
                    {activeEntry.missingPunch ? (
                      <>
                        <AlertTriangle className="size-4 text-amber-600" aria-hidden="true" />
                        <span className="text-amber-800">Thiếu chấm</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="size-4 text-emerald-600" aria-hidden="true" />
                        <span>Đủ lượt</span>
                      </>
                    )}
                  </dd>
                </div>
              </dl>

              <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-xl border border-border bg-card p-3">
                  <div className="text-xs text-ink-muted">Phạt đi muộn</div>
                  <div
                    className={`mt-1 text-sm font-semibold tabular-nums ${
                      latePenalty > 0 ? 'text-rose-700' : 'text-ink'
                    }`}
                  >
                    {formatCurrency(latePenalty)}
                  </div>
                  {detail?.latePenaltyWaived ? (
                    <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                      <ShieldCheck className="size-3" aria-hidden="true" />
                      Đã miễn phạt
                    </span>
                  ) : null}
                </div>
                <div className="rounded-xl border border-border bg-card p-3">
                  <div className="text-xs text-ink-muted">Phạt quên chấm</div>
                  <div
                    className={`mt-1 text-sm font-semibold tabular-nums ${
                      missingPunchPenalty > 0 ? 'text-rose-700' : 'text-ink'
                    }`}
                  >
                    {formatCurrency(missingPunchPenalty)}
                  </div>
                  {detail?.missingPunchPenaltyWaived ? (
                    <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                      <ShieldCheck className="size-3" aria-hidden="true" />
                      Đã miễn phạt
                    </span>
                  ) : null}
                </div>
                <div className="rounded-xl border border-border bg-card p-3">
                  <div className="text-xs text-ink-muted">Tổng phạt</div>
                  <div
                    className={`mt-1 text-sm font-bold tabular-nums ${
                      totalPenalty > 0 ? 'text-rose-700' : 'text-ink'
                    }`}
                  >
                    {formatCurrency(totalPenalty)}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-card p-3">
                  <div className="text-xs text-ink-muted">Thưởng thủ công</div>
                  <div
                    className={`mt-1 text-sm font-semibold tabular-nums ${
                      manualReward > 0 ? 'text-emerald-700' : 'text-ink-muted'
                    }`}
                  >
                    {formatCurrency(manualReward)}
                  </div>
                </div>
              </div>
            </section>

            {effectiveLayer?.hasApprovedOverlay ? (
              <section
                data-testid="timesheet-effective-overlay"
                className="space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-emerald-950">Hiệu lực tính công</h3>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {appliedSources.map((src) => (
                      <Badge key={`${src.source}-${src.requestId}-${src.domain}`} tone="mint">
                        {src.label}
                      </Badge>
                    ))}
                    {effectiveLayer.statusFlags?.includes('WRONG_SHIFT') ? (
                      <StatusBadge status="WRONG_SHIFT" />
                    ) : null}
                    {effectiveLayer.statusFlags?.includes('FORGOT_CHECKOUT') ? (
                      <StatusBadge status="FORGOT_CHECKOUT" />
                    ) : null}
                  </div>
                </div>
                <div className="grid gap-2 text-xs sm:grid-cols-2">
                  <div>
                    <span className="text-emerald-900/75">Ca hiệu lực: </span>
                    <span className="font-medium text-emerald-950">
                      {effectiveLayer.schedule
                        ? `${effectiveLayer.schedule.name} (${effectiveLayer.schedule.startTime}–${effectiveLayer.schedule.endTime})`
                        : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-emerald-900/75">Chi nhánh: </span>
                    <span className="font-medium text-emerald-950">
                      {effectiveLayer.attendanceBranchName ?? effectiveLayer.branchName ?? '—'}
                    </span>
                  </div>
                </div>
                {effectiveLayer.sessions?.length ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {effectiveLayer.sessions.map((session) => (
                      <div
                        key={`${session.id ?? 'eff'}-${session.sequence}`}
                        className="rounded-lg bg-white/85 px-3 py-2 text-xs tabular-nums"
                      >
                        <div className="font-medium text-emerald-900">
                          {effectiveLayer.sessions.length > 1
                            ? `Ca ${session.sequence}`
                            : 'Giờ tính công'}
                        </div>
                        <div className="mt-0.5 font-semibold text-emerald-950">
                          In: {formatVnTime(session.checkInAt, { seconds: false }) || '—'} · Out:{' '}
                          {formatVnTime(session.checkOutAt, { seconds: false }) || '—'}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            ) : null}

            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-ink">Chấm công thực tế</h3>
                {detail?.sessions.length ? (
                  <span className="text-xs text-ink-muted">{detail.sessions.length} phiên</span>
                ) : null}
              </div>

              {detailQuery.isLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-24 w-full rounded-xl" />
                  <Skeleton className="h-16 w-full rounded-xl" />
                </div>
              ) : detail?.sessions.length ? (
                <div className="space-y-2.5">
                  {detail.sessions.map((session) => (
                    <SessionCard
                      key={session.id}
                      session={session}
                      employeeName={activeEntry.employee.fullName}
                      onPreviewPhoto={setLightboxPhoto}
                    />
                  ))}
                </div>
              ) : detail?.checkInPhoto ||
                detail?.checkOutPhoto ||
                typeof detail?.checkInLat === 'number' ||
                typeof detail?.checkOutLat === 'number' ||
                detail?.checkInLocationLabel ||
                detail?.checkOutLocationLabel ? (
                <div className="space-y-2.5 rounded-xl border border-border bg-card p-3">
                  <div className="space-y-1.5">
                    <GpsCoordinateRow
                      label="Vị trí vào"
                      lat={detail.checkInLat}
                      lng={detail.checkInLng}
                      accuracyMeters={detail.checkInAccuracyMeters}
                      distanceMeters={detail.checkInDistanceMeters}
                      locationName={detail.checkInLocationLabel}
                    />
                    <GpsCoordinateRow
                      label="Vị trí ra"
                      lat={detail.checkOutLat}
                      lng={detail.checkOutLng}
                      accuracyMeters={detail.checkOutAccuracyMeters}
                      distanceMeters={detail.checkOutDistanceMeters}
                      locationName={detail.checkOutLocationLabel}
                    />
                  </div>
                  {detail.checkInPhoto || detail.checkOutPhoto ? (
                    <div className="grid grid-cols-2 gap-2.5">
                      {detail.checkInPhoto ? (
                        <PhotoThumbnail
                          src={detail.checkInPhoto}
                          label={`Ảnh vào · ${checkInDisplay}`}
                          caption={`${activeEntry.employee.fullName} · Ảnh vào`}
                          onPreview={setLightboxPhoto}
                        />
                      ) : null}
                      {detail.checkOutPhoto ? (
                        <PhotoThumbnail
                          src={detail.checkOutPhoto}
                          label={`Ảnh ra · ${checkOutDisplay}`}
                          caption={`${activeEntry.employee.fullName} · Ảnh ra`}
                          onPreview={setLightboxPhoto}
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-border bg-canvas/40 px-3 py-4 text-sm text-ink-muted">
                  Chưa có phiên chấm công trong ngày này.
                </div>
              )}
            </section>

            {detail?.approvalItems.length ||
            detail?.approvalReasons.length ||
            detail?.approvalEvidencePhotos.length ? (
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                    <FileCheck2 className="size-4 text-ink-muted" aria-hidden="true" />
                    Yêu cầu duyệt liên quan
                  </h3>
                  {detail.approvalReviewedAt ? (
                    <span className="text-xs text-ink-muted">
                      Duyệt lúc {formatVnDateTime(detail.approvalReviewedAt)}
                      {detail.approvalReviewedByName ? ` · ${detail.approvalReviewedByName}` : ''}
                    </span>
                  ) : null}
                </div>

                {detail.approvalItems.length ? (
                  <div className="space-y-2">
                    {detail.approvalItems.map((item, idx) => {
                      const timeParts = [
                        item.proposedCheckIn
                          ? `In: ${formatProposedTime(item.proposedCheckIn)}`
                          : '',
                        item.proposedCheckOut
                          ? `Out: ${formatProposedTime(item.proposedCheckOut)}`
                          : '',
                        item.proposedCheckIn2
                          ? `In 2: ${formatProposedTime(item.proposedCheckIn2)}`
                          : '',
                        item.proposedCheckOut2
                          ? `Out 2: ${formatProposedTime(item.proposedCheckOut2)}`
                          : '',
                      ].filter(Boolean);

                      return (
                        <div
                          key={`${item.type}-${idx}`}
                          className="rounded-xl border border-border bg-card p-3 text-sm"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium text-ink">
                              {APPROVAL_TYPE_LABEL[item.type] ?? item.type}
                            </span>
                            <StatusBadge status={item.decision} />
                          </div>
                          {item.workScheduleName ? (
                            <p className="mt-1 text-xs text-ink-muted">
                              Ca đề xuất: {item.workScheduleName}
                            </p>
                          ) : null}
                          {timeParts.length ? (
                            <p className="mt-1 text-xs tabular-nums text-ink-muted">
                              {timeParts.join(' · ')}
                            </p>
                          ) : null}
                          {item.type === 'OVERTIME' ? (
                            <p className="mt-1 text-xs tabular-nums text-ink-muted">
                              {item.manualScheduleTimes
                                ? item.manualScheduleTimes.secondStartTime &&
                                  item.manualScheduleTimes.secondEndTime
                                  ? `Ca làm thêm · Ca 1: ${item.manualScheduleTimes.startTime}–${item.manualScheduleTimes.endTime} · Ca 2: ${item.manualScheduleTimes.secondStartTime}–${item.manualScheduleTimes.secondEndTime}`
                                  : `Ca làm thêm: ${item.manualScheduleTimes.startTime}–${item.manualScheduleTimes.endTime}`
                                : `Xin OT: ${item.overtimeMinutes ?? 0}p${
                                    item.overtimeApprovedMinutes !== undefined &&
                                    item.overtimeApprovedMinutes !== null
                                      ? ` · Duyệt: ${item.overtimeApprovedMinutes}p`
                                      : ''
                                  }`}
                            </p>
                          ) : null}
                          {typeof item.missingPunchPenalty === 'number' ? (
                            <p className="mt-1 text-xs tabular-nums text-ink-muted">
                              Phạt quên chấm: {formatCurrency(item.missingPunchPenalty)}
                            </p>
                          ) : null}
                          {typeof item.manualLatePenalty === 'number' ? (
                            <p className="mt-1 text-xs tabular-nums text-ink-muted">
                              Phạt đi muộn điều chỉnh: {formatCurrency(item.manualLatePenalty)}
                            </p>
                          ) : null}
                          {item.note ? (
                            <p className="mt-1.5 text-xs text-ink">{item.note}</p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : detail.approvalReasons.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {detail.approvalReasons.map((reason, idx) => (
                      <Badge key={`${reason}-${idx}`} tone="neutral">
                        {APPROVAL_TYPE_LABEL[reason] ?? reason}
                      </Badge>
                    ))}
                  </div>
                ) : null}

                {detail.approvalEvidencePhotos.length ? (
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {detail.approvalEvidencePhotos.map((photo, idx) => (
                      <PhotoThumbnail
                        key={`${photo.slice(-16)}-${idx}`}
                        src={photo}
                        label={`Ảnh chứng minh ${idx + 1}`}
                        caption={`${activeEntry.employee.fullName} · Ảnh chứng minh ${idx + 1}`}
                        onPreview={setLightboxPhoto}
                      />
                    ))}
                  </div>
                ) : null}
              </section>
            ) : null}

            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-ink">Yêu cầu bù công liên quan</h3>
                {detail?.correctionRequests.length ? (
                  <span className="text-xs text-ink-muted">
                    {detail.correctionRequests.length} phiếu
                  </span>
                ) : null}
              </div>

              {detailQuery.isLoading ? (
                <Skeleton className="h-16 w-full rounded-xl" />
              ) : detail?.correctionRequests.length ? (
                <div className="space-y-2">
                  {detail.correctionRequests.map((req) => {
                    const times = [
                      req.proposedCheckIn
                        ? `In: ${formatVnTime(req.proposedCheckIn, { seconds: false })}`
                        : '',
                      req.proposedCheckOut
                        ? `Out: ${formatVnTime(req.proposedCheckOut, { seconds: false })}`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <div
                        key={req.id}
                        className="space-y-2 rounded-xl border border-border bg-card p-3 text-sm"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium tabular-nums text-ink">
                            {times || formatVnDate(req.workDate)}
                          </span>
                          <div className="flex items-center gap-2">
                            <StatusBadge status={req.status} />
                            {canOpenApprovals ? (
                              <Button
                                asChild
                                size="sm"
                                variant="secondary"
                                className="h-7 px-2 text-xs"
                              >
                                <Link
                                  href={`/dashboard/phe-duyet?correctionId=${encodeURIComponent(req.id)}`}
                                  onClick={() => onOpenChange(false)}
                                >
                                  Chi tiết
                                  <ArrowUpRight className="size-3.5" aria-hidden="true" />
                                </Link>
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        <p className="text-xs text-ink">{req.reason}</p>
                        {req.reviewNote ? (
                          <p className="rounded-lg bg-canvas/70 px-2.5 py-1.5 text-xs text-ink-muted">
                            Phản hồi: {req.reviewNote}
                          </p>
                        ) : null}
                        {(() => {
                          const photos = req.evidencePhotos?.length
                            ? req.evidencePhotos
                            : req.evidencePhoto
                              ? [req.evidencePhoto]
                              : [];
                          if (!photos.length) return null;
                          return (
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                              {photos.map((photo, idx) => (
                                <PhotoThumbnail
                                  key={`${req.id}-photo-${idx}`}
                                  src={photo}
                                  label={
                                    photos.length > 1 ? `Ảnh bù công ${idx + 1}` : 'Ảnh bù công'
                                  }
                                  caption={`${activeEntry.employee.fullName} · Bù công ${formatVnDate(req.workDate)}`}
                                  onPreview={setLightboxPhoto}
                                />
                              ))}
                            </div>
                          );
                        })()}
                        <p className="text-[11px] text-ink-subtle">
                          Gửi lúc {formatVnDateTime(req.createdAt)}
                          {req.reviewedBy?.fullName
                            ? ` · Duyệt bởi ${req.reviewedBy.fullName}`
                            : ''}
                        </p>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-border bg-canvas/40 px-3 py-3 text-sm text-ink-muted">
                  Không có yêu cầu bù công liên quan.
                </div>
              )}
            </section>

            {notesList.length ? (
              <section className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                  <MessageSquareText className="size-4 text-ink-muted" aria-hidden="true" />
                  Ghi chú
                </h3>
                <div className="space-y-2 rounded-xl border border-border bg-canvas/40 p-3 text-sm">
                  {notesList.map((item) => (
                    <div key={item.label}>
                      <div className="text-xs font-medium text-ink-muted">{item.label}</div>
                      <p className="mt-0.5 whitespace-pre-wrap text-ink">{item.text}</p>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
          </div>

          <div className="shrink-0 border-t border-border bg-card px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6">
            <div className="flex flex-wrap items-center justify-end gap-2">
              {canOpenApprovals ? (
                <Button asChild variant="secondary" className="min-h-11">
                  <Link href="/dashboard/phe-duyet">
                    Phiếu duyệt
                    <ArrowUpRight className="size-4" aria-hidden="true" />
                  </Link>
                </Button>
              ) : null}
              {canEditAttendanceRecord ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11"
                  disabled={editingAttendancePending}
                  onClick={() =>
                    onEditAttendance?.({
                      attendanceId: resolvedAttendanceId,
                      employeeId: activeEntry.employeeId,
                      workDate: activeEntry.workDate,
                    })
                  }
                >
                  <Pencil className="size-4" aria-hidden="true" />
                  {editingAttendancePending
                    ? 'Đang mở…'
                    : canEditDirectTime
                      ? 'Sửa chấm công'
                      : 'Đổi ca / Phê duyệt'}
                </Button>
              ) : null}
              {canReadAttendance ? (
                <Button asChild variant="secondary" className="min-h-11">
                  <Link href={attendanceHref}>
                    {resolvedAttendanceId ? 'Bản ghi chấm công' : 'Chấm công / Bù công'}
                    <ArrowUpRight className="size-4" aria-hidden="true" />
                  </Link>
                </Button>
              ) : null}
              <Button type="button" className="min-h-11" onClick={() => onOpenChange(false)}>
                Đóng
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(lightboxPhoto)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setLightboxPhoto(null);
        }}
      >
        <DialogContent
          aria-describedby={undefined}
          className="max-w-4xl bg-ink p-3 text-white sm:p-4"
        >
          <DialogTitle className="pr-12 !text-base !font-semibold text-white">
            {lightboxPhoto?.caption ?? lightboxPhoto?.label ?? 'Ảnh chấm công'}
          </DialogTitle>
          {lightboxPhoto ? (
            <div className="mt-3 flex items-center justify-center overflow-hidden rounded-xl bg-black/40">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resolveClientUrl(lightboxPhoto.src)}
                alt={lightboxPhoto.label}
                decoding="async"
                className="max-h-[78dvh] w-auto max-w-full object-contain"
              />
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
