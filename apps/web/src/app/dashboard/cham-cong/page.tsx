'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  Camera,
  FilePenLine,
  Filter,
  Fingerprint,
  MapPin,
  RefreshCw,
  X,
} from 'lucide-react';
import type { ColumnDef } from '@tanstack/react-table';
import { PageHeader } from '@/components/shared/page-header';
import { DataTable } from '@/components/shared/data-table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useAuthStore } from '@/stores/auth-store';
import { vnTodayIso } from '@/lib/vn-time';
import { WorkApprovalRequestDialog } from '@/features/approvals/work-approval-request-dialog';
import { IosPermissionGuideCard } from '@/components/shared/ios-permission-guide-card';
import { isIosWebEnvironment, queryWebPermissionState } from '@/lib/ios-permission-guide';
import { getDeviceIntegrityPlugin } from '@/lib/mobile-app';
import {
  classifyAttendanceLocationError,
  findPreferredAttendanceLocation,
  getAttendanceLocation,
  openNativeLocationSettings,
  type AttendanceLocationErrorCode,
  type AttendanceLocationFix,
  type PreferredAttendanceLocation,
} from '@/features/attendance/attendance-location';
import {
  useAttendanceBranchOptions,
  useAttendanceHistory,
  type AttendanceHistoryFilters,
  useAttendanceIncidentStatus,
  useAttendanceList,
  useEligibleLocations,
  useMyAttendanceSummary,
  type AttendanceRecord,
} from '@/features/attendance/api';
import {
  ATTENDANCE_INCIDENT_LABELS,
  getEmployeeIncidentSuggestions,
  syncBackendIncidentStatus,
  type AttendanceIncidentCounterResult,
  type AttendanceIncidentPrefill,
} from '@/features/attendance/incident-suggestion';
import { AttendanceExportDialog } from '@/features/attendance/attendance-export-dialog';
import {
  ATTENDANCE_STATUS_FILTER_OPTIONS,
  AttendanceStatusBadges,
} from '@/features/attendance/attendance-status-badges';
import {
  ApprovalStatus,
  AttendanceDayDialog,
  dateOf,
  RECORD_COLUMNS,
  timeOf,
} from '@/features/attendance/attendance-day-dialog';

import { AttendancePageSkeleton, ScannerPanelSkeleton } from '@/components/shared/page-skeletons';

const ScannerLoading = () => <ScannerPanelSkeleton />;
const ManualAttendanceLoading = () => (
  <Dialog open>
    <DialogContent>
      <DialogTitle>Chấm công thủ công</DialogTitle>
      <DialogDescription className="sr-only">
        Đang tải biểu mẫu chấm công thủ công.
      </DialogDescription>
      <div
        className="flex min-h-28 items-center justify-center text-sm text-ink-muted"
        role="status"
        aria-live="polite"
      >
        Đang tải biểu mẫu chấm công…
      </div>
    </DialogContent>
  </Dialog>
);

const CheckScanner = dynamic(
  () => import('@/features/attendance/check-scanner').then((module) => module.CheckScanner),
  { ssr: false, loading: ScannerLoading },
);
const ManualAttendanceDialog = dynamic(
  () =>
    import('@/features/attendance/manual-attendance-dialog').then(
      (module) => module.ManualAttendanceDialog,
    ),
  { ssr: false, loading: ManualAttendanceLoading },
);
const EnrollScanner = dynamic(
  () => import('@/features/attendance/enroll-scanner').then((module) => module.EnrollScanner),
  { ssr: false, loading: ScannerLoading },
);

/** Attendance capture is always scoped to the logged-in account. */
function PunchCameraDialog({
  open,
  onOpenChange,
  onOpenIncidentApproval,
  onIncidentUpdated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenIncidentApproval: (prefill: AttendanceIncidentPrefill) => void;
  onIncidentUpdated: (state: AttendanceIncidentCounterResult | null) => void;
}) {
  const employeeId = useAuthStore((state) => state.user?.employeeId);
  const { data: eligibleLocations } = useEligibleLocations(employeeId ?? '');
  const { data: summary } = useMyAttendanceSummary();
  const latest = summary?.today?.sessions.at(-1);
  const derivedKind: 'check-in' | 'check-out' =
    !latest || latest.checkOutAt ? 'check-in' : 'check-out';
  const [lockedKind, setLockedKind] = useState<'check-in' | 'check-out' | null>(null);
  const kind = lockedKind ?? derivedKind;
  const [preflightCoords, setPreflightCoords] = useState<AttendanceLocationFix | null>(null);
  const locationRequestRef = useRef<{
    employeeId: string;
    promise: Promise<AttendanceLocationFix>;
  } | null>(null);
  const [mode, setMode] = useState<'camera' | 'manual'>('camera');
  const [receiptVisible, setReceiptVisible] = useState(false);
  const [manualSession, setManualSession] = useState<{
    photo?: string;
    coords: { lat: number; lng: number; accuracyMeters: number } | null;
    exceptionType:
      | 'GPS_UNAVAILABLE'
      | 'GPS_PERMISSION_DENIED'
      | 'OUTSIDE_GEOFENCE'
      | 'CAMERA_PERMISSION_DENIED'
      | 'FACE_UNRECOGNIZED';
  } | null>(null);

  useEffect(() => {
    if (!open || !employeeId) return;
    const existingRequest = locationRequestRef.current;
    const request =
      existingRequest?.employeeId === employeeId
        ? existingRequest.promise
        : getAttendanceLocation(true, { promptEnableLocation: true });
    locationRequestRef.current = { employeeId, promise: request };
    let cancelled = false;
    void request
      .then((fix) => {
        if (!cancelled) setPreflightCoords(fix);
      })
      .catch(() => {
        if (!cancelled) setPreflightCoords(null);
      });
    return () => {
      cancelled = true;
    };
  }, [employeeId, open]);

  const preflightLocation: PreferredAttendanceLocation | null = useMemo(
    () =>
      preflightCoords && eligibleLocations
        ? findPreferredAttendanceLocation(preflightCoords, eligibleLocations)
        : null,
    [eligibleLocations, preflightCoords],
  );

  useEffect(() => {
    if (open) {
      setLockedKind((current) => current ?? derivedKind);
      return;
    }
    locationRequestRef.current = null;
    setLockedKind(null);
    setMode('camera');
    setReceiptVisible(false);
    setManualSession(null);
  }, [derivedKind, open]);

  const closePunch = () => {
    setMode('camera');
    setReceiptVisible(false);
    setManualSession(null);
    onOpenChange(false);
  };

  return (
    <>
      <Dialog
        open={open && mode === 'camera'}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closePunch();
        }}
      >
        <DialogContent
          className={
            receiptVisible
              ? 'w-[calc(100vw-2rem)] max-w-md rounded-card border border-emerald-200 bg-emerald-50 p-0 shadow-card-hover'
              : 'left-0 top-0 h-[100dvh] max-h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 overflow-hidden rounded-none border-0 p-0 md:left-1/2 md:top-1/2 md:h-[min(88dvh,48rem)] md:max-h-[88dvh] md:w-[min(92vw,60rem)] md:max-w-[60rem] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:border'
          }
        >
          <DialogTitle className="sr-only">Chấm công cá nhân</DialogTitle>
          <DialogDescription className="sr-only">
            Quét khuôn mặt và vị trí để ghi nhận lượt chấm công.
          </DialogDescription>
          {employeeId ? (
            <CheckScanner
              key={`${employeeId}-${kind}`}
              kind={kind}
              approvalEmployeeId={employeeId}
              initialLocation={preflightCoords}
              preflightLocation={preflightLocation}
              compactReceipt
              onReceiptVisibleChange={setReceiptVisible}
              onPunchCompleted={closePunch}
              onOpenIncidentApproval={(prefill) => {
                closePunch();
                onOpenIncidentApproval(prefill);
              }}
              onIncidentUpdated={onIncidentUpdated}
              onManualRequired={(data) => {
                setManualSession(data);
                setMode('manual');
              }}
              onExit={closePunch}
            />
          ) : (
            <p className="m-5 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              Tài khoản này chưa được liên kết với hồ sơ nhân viên.
            </p>
          )}
        </DialogContent>
      </Dialog>
      {employeeId && open && mode === 'manual' ? (
        <ManualAttendanceDialog
          open
          employeeId={employeeId}
          kind={kind}
          initialPhoto={manualSession?.photo}
          coords={manualSession?.coords ?? null}
          exceptionType={manualSession?.exceptionType ?? 'FACE_UNRECOGNIZED'}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) closePunch();
          }}
          onCompleted={closePunch}
        />
      ) : null}
    </>
  );
}

function LegacyHistoryRedirect() {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    const target = new URLSearchParams();
    target.set('view', 'daily');
    searchParams.forEach((value, key) => {
      if (key === 'mode' || key === 'view') return;
      target.append(key, value);
    });
    router.replace(`/dashboard/bang-cong?${target.toString()}`);
  }, [router, searchParams]);

  return (
    <div
      className="flex min-h-48 items-center justify-center text-sm text-ink-muted"
      role="status"
      aria-live="polite"
    >
      Đang chuyển sang Bảng công…
    </div>
  );
}

// ---- Self-service employee view ----
function PersonalView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: me } = useMyAttendanceSummary();
  const employeeId = useAuthStore((state) => state.user?.employeeId);
  const { data: branches } = useAttendanceBranchOptions(Boolean(employeeId));
  const { data: eligibleLocations } = useEligibleLocations(employeeId ?? '');
  const [heroCoords, setHeroCoords] = useState<AttendanceLocationFix | null>(null);
  const [heroGpsLoading, setHeroGpsLoading] = useState(false);
  const [heroGpsError, setHeroGpsError] = useState(false);
  const [heroGpsErrorCode, setHeroGpsErrorCode] = useState<AttendanceLocationErrorCode | null>(
    null,
  );
  const [heroGpsErrorMessage, setHeroGpsErrorMessage] = useState('');
  const [filters, setFilters] = useState({
    from: '',
    to: '',
    branchId: '',
    status: '',
    approvalStatus: '',
  });
  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  const hasActiveFilters = activeFilterCount > 0;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [detailRecord, setDetailRecord] = useState<AttendanceRecord | null>(null);
  const historyQuery = useMemo(
    () => ({
      ...(employeeId ? { employeeId } : {}),
      ...(filters.branchId ? { branchId: filters.branchId } : {}),
      ...(filters.from ? { from: filters.from } : {}),
      ...(filters.to ? { to: filters.to } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.approvalStatus
        ? {
            approvalStatus: filters.approvalStatus as 'APPROVED' | 'PENDING' | 'REJECTED',
          }
        : {}),
    }),
    [employeeId, filters],
  );
  const { data: myHistory, isLoading: isLoadingHistory } = useAttendanceHistory(historyQuery);
  const personalColumns = useMemo<ColumnDef<AttendanceRecord>[]>(() => RECORD_COLUMNS, []);
  const [punchOpen, setPunchOpen] = useState(false);
  const [workApprovalOpen, setWorkApprovalOpen] = useState(false);
  const [workApprovalDate, setWorkApprovalDate] = useState<string | undefined>(undefined);
  const [incidentPrefill, setIncidentPrefill] = useState<AttendanceIncidentPrefill | null>(null);
  const [incidentSuggestions, setIncidentSuggestions] = useState<AttendanceIncidentCounterResult[]>(
    [],
  );
  const [faceEnrollOpen, setFaceEnrollOpen] = useState(false);
  const canCreateAttendance = useAuthStore((state) => state.hasPermission('attendance:create'));
  const canReadAttendance = useAuthStore((state) => state.hasPermission('attendance:read'));
  const canCreateLeave = useAuthStore((state) => state.hasPermission('leave:create'));
  const todayKey = vnTodayIso();
  const { data: todayRecords } = useAttendanceList(todayKey, Boolean(employeeId));
  const { data: backendIncidentStatus, refetch: refetchIncidentStatus } =
    useAttendanceIncidentStatus(
      todayKey,
      Boolean(employeeId) && (canCreateAttendance || canReadAttendance),
    );

  const refreshLocalSuggestions = useCallback(() => {
    if (!employeeId) {
      setIncidentSuggestions([]);
      return;
    }
    setIncidentSuggestions(getEmployeeIncidentSuggestions(employeeId, todayKey));
  }, [employeeId, todayKey]);

  useEffect(() => {
    refreshLocalSuggestions();
  }, [refreshLocalSuggestions]);

  useEffect(() => {
    if (!employeeId || !backendIncidentStatus) return;
    const synced = syncBackendIncidentStatus(employeeId, backendIncidentStatus);
    setIncidentSuggestions(synced);
  }, [backendIncidentStatus, employeeId]);

  const openIncidentApproval = useCallback((prefill: AttendanceIncidentPrefill) => {
    setPunchOpen(false);
    setWorkApprovalDate(undefined);
    setIncidentPrefill(prefill);
    setWorkApprovalOpen(true);
  }, []);

  const openCorrectionApproval = useCallback((targetWorkDate?: string) => {
    setDetailRecord(null);
    setPunchOpen(false);
    setIncidentPrefill(null);
    setWorkApprovalDate(targetWorkDate);
    setWorkApprovalOpen(true);
  }, []);

  useEffect(() => {
    if (searchParams.get('requestCorrection') !== '1' || !canCreateAttendance || !employeeId) {
      return;
    }
    const requestedDate = searchParams.get('workDate')?.slice(0, 10) || undefined;
    openCorrectionApproval(requestedDate);
    router.replace('/dashboard/cham-cong', { scroll: false });
  }, [canCreateAttendance, employeeId, openCorrectionApproval, router, searchParams]);

  const refreshHeroLocation = useCallback(
    (forceFresh = false) => {
      if (!employeeId) return;
      setHeroGpsLoading(true);
      setHeroGpsError(false);
      setHeroGpsErrorCode(null);
      setHeroGpsErrorMessage('');
      void getAttendanceLocation(forceFresh, { promptEnableLocation: true })
        .then((fix) => {
          setHeroCoords(fix);
          setHeroGpsError(false);
          setHeroGpsErrorCode(null);
          setHeroGpsErrorMessage('');
        })
        .catch((caught: unknown) => {
          const classified = classifyAttendanceLocationError(caught);
          setHeroGpsError(true);
          setHeroGpsErrorCode(classified.code);
          setHeroGpsErrorMessage(classified.message);
        })
        .finally(() => {
          setHeroGpsLoading(false);
        });
    },
    [employeeId],
  );

  useEffect(() => {
    refreshHeroLocation(false);
  }, [refreshHeroLocation]);

  useEffect(() => {
    if (!employeeId || !isIosWebEnvironment()) return;
    let active = true;
    void queryWebPermissionState('geolocation').then((state) => {
      if (!active || state !== 'denied') return;
      setHeroGpsError(true);
      setHeroGpsErrorCode('PERMISSION_DENIED');
      setHeroGpsErrorMessage(
        'Quyền Vị trí đang bị từ chối. Hãy bật quyền Vị trí cho Safari rồi thử lại.',
      );
    });
    return () => {
      active = false;
    };
  }, [employeeId]);

  const heroLocation = useMemo<PreferredAttendanceLocation | null>(
    () =>
      heroCoords && eligibleLocations?.length
        ? findPreferredAttendanceLocation(heroCoords, eligibleLocations)
        : null,
    [eligibleLocations, heroCoords],
  );

  const todayRecord = todayRecords?.[0];
  const today = me?.today;
  const attendanceStatus = todayRecord?.status ?? today?.status;
  const todayIsWrongShift = Boolean(todayRecord?.isWrongShift ?? today?.isWrongShift);
  const todayIsForgotCheckout = Boolean(todayRecord?.isForgotCheckout ?? today?.isForgotCheckout);
  const todayStatusFlags = todayRecord?.statusFlags ?? today?.statusFlags;
  const todaySessions = todayRecord?.sessions ?? today?.sessions ?? [];
  const sessionCount = todaySessions.length;
  const latestSession = todaySessions.at(-1);
  const nextPunchIsCheckIn = !latestSession || Boolean(latestSession.checkOutAt);
  const nextShiftNumber = nextPunchIsCheckIn
    ? Math.min(sessionCount + 1, 2)
    : Math.max(1, Math.min(sessionCount, 2));
  const punchButtonLabel = nextPunchIsCheckIn
    ? `Chấm vào Ca ${nextShiftNumber}`
    : `Chấm ra Ca ${nextShiftNumber}`;
  const shift1 = todaySessions[0];
  const shift2 = todaySessions[1];
  const clearFilters = () =>
    setFilters({
      from: '',
      to: '',
      branchId: '',
      status: '',
      approvalStatus: '',
    });

  return (
    <div className="space-y-4 sm:space-y-6">
      <PageHeader title="Chấm công" />

      <section className="min-w-0 rounded-card border border-border bg-card p-4 shadow-card sm:p-6">
        <div className="flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1 space-y-2.5">
            {/* Live GPS status row */}
            <div className="flex min-w-0 items-center justify-between gap-2 rounded-xl bg-canvas/80 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2 text-xs sm:text-sm">
                <MapPin
                  className={`size-4 shrink-0 ${
                    heroLocation?.inRange
                      ? 'text-emerald-600'
                      : heroGpsError || (heroLocation && !heroLocation.inRange)
                        ? 'text-amber-600'
                        : 'text-purple-700'
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate font-medium text-ink">
                  {heroGpsLoading
                    ? 'Đang lấy GPS…'
                    : heroLocation
                      ? heroLocation.location.branchName || heroLocation.location.name
                      : heroGpsError
                        ? 'Chưa xác định GPS'
                        : 'Sẵn sàng GPS'}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {heroLocation ? (
                  <Badge tone={heroLocation.inRange ? 'mint' : 'amber'}>
                    <span className="whitespace-nowrap tabular-nums">
                      {heroLocation.inRange
                        ? 'Trong phạm vi'
                        : `Cách ${Math.round(heroLocation.distanceMeters)} m`}
                    </span>
                  </Badge>
                ) : null}
                <button
                  type="button"
                  aria-label="Cập nhật vị trí GPS"
                  title="Cập nhật GPS"
                  onClick={() => refreshHeroLocation(true)}
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-card hover:text-ink"
                >
                  <RefreshCw className={`size-3.5 ${heroGpsLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {heroGpsError && heroGpsErrorCode === 'PERMISSION_DENIED' && isIosWebEnvironment() ? (
              <IosPermissionGuideCard
                permission="location"
                variant="light"
                onRetry={() => refreshHeroLocation(true)}
              />
            ) : heroGpsError &&
              (heroGpsErrorCode === 'LOCATION_SERVICES_DISABLED' ||
                heroGpsErrorCode === 'LOCATION_SERVICES_DENIED') ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-950"
              >
                <span className="min-w-0 flex-1 leading-snug">
                  {heroGpsErrorMessage ||
                    'Dịch vụ định vị (GPS) trên điện thoại đang tắt. Hãy bật Vị trí để chấm công.'}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    className="h-8"
                    onClick={() => refreshHeroLocation(true)}
                  >
                    <MapPin className="size-3.5" /> Bật định vị
                  </Button>
                  {getDeviceIntegrityPlugin()?.openLocationSettings ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="h-8 bg-white"
                      onClick={() => void openNativeLocationSettings()}
                    >
                      Cài đặt
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* Today's status & Shift 1 / Shift 2 strip */}
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {attendanceStatus ? (
                <>
                  <AttendanceStatusBadges
                    status={attendanceStatus}
                    isWrongShift={todayIsWrongShift}
                    isForgotCheckout={todayIsForgotCheckout}
                    statusFlags={todayStatusFlags}
                  />
                  <ApprovalStatus status={today?.approvalDisplayStatus} />
                </>
              ) : (
                <Badge tone="neutral">Chưa chấm vào</Badge>
              )}
              {sessionCount > 0 ? (
                <span className="whitespace-nowrap text-xs font-medium tabular-nums text-ink-muted">
                  {sessionCount} phiên
                </span>
              ) : null}
            </div>
            {todayIsForgotCheckout && canCreateAttendance && employeeId ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
              >
                <span className="font-medium">Quên checkout</span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-8 bg-white text-red-700 hover:bg-red-100"
                  onClick={() => openCorrectionApproval(todayKey)}
                >
                  <FilePenLine className="size-3.5" /> Xin duyệt sửa giờ
                </Button>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-canvas/70 px-3 py-2">
                <div className="text-xs font-medium text-ink-muted">Ca 1</div>
                <div className="mt-0.5 whitespace-nowrap text-sm font-semibold tabular-nums text-ink">
                  {timeOf(shift1?.checkInAt ?? today?.checkInAt) || '—'} ·{' '}
                  {timeOf(shift1?.checkOutAt ?? (sessionCount <= 1 ? today?.checkOutAt : null)) ||
                    '—'}
                </div>
              </div>
              <div className="rounded-xl bg-canvas/70 px-3 py-2">
                <div className="text-xs font-medium text-ink-muted">Ca 2</div>
                <div className="mt-0.5 whitespace-nowrap text-sm font-semibold tabular-nums text-ink">
                  {timeOf(shift2?.checkInAt) || '—'} · {timeOf(shift2?.checkOutAt) || '—'}
                </div>
              </div>
            </div>
          </div>

          <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto sm:flex-row">
            <Button
              className="min-h-12 w-full bg-purple-700 text-white hover:bg-purple-800 sm:min-h-11 sm:w-auto"
              onClick={() => setPunchOpen(true)}
            >
              <Camera className="size-4 shrink-0" /> {punchButtonLabel}
            </Button>
            {(canCreateAttendance || canCreateLeave) && employeeId ? (
              <Button
                type="button"
                variant="secondary"
                className="min-h-11 w-full sm:w-auto"
                onClick={() => {
                  setWorkApprovalDate(undefined);
                  setIncidentPrefill(null);
                  setWorkApprovalOpen(true);
                }}
              >
                <FilePenLine className="size-4 shrink-0" /> Xin duyệt
              </Button>
            ) : null}
          </div>
        </div>
      </section>
      <PunchCameraDialog
        open={punchOpen}
        onOpenChange={setPunchOpen}
        onOpenIncidentApproval={openIncidentApproval}
        onIncidentUpdated={(state) => {
          refreshLocalSuggestions();
          if (state === null) {
            void refetchIncidentStatus();
          }
        }}
      />
      <WorkApprovalRequestDialog
        open={workApprovalOpen}
        onOpenChange={(nextOpen) => {
          setWorkApprovalOpen(nextOpen);
          if (!nextOpen) {
            setIncidentPrefill(null);
            setWorkApprovalDate(undefined);
          }
        }}
        defaultType={canCreateAttendance ? 'MISSED_PUNCH' : 'LEAVE'}
        defaultDate={workApprovalDate}
        employeeId={employeeId ?? undefined}
        incidentPrefill={incidentPrefill}
        onSuccess={() => {
          refreshLocalSuggestions();
          void refetchIncidentStatus();
        }}
      />

      {canCreateAttendance && employeeId && incidentSuggestions.length > 0 ? (
        <div className="space-y-3" aria-live="polite">
          {incidentSuggestions.map((item) =>
            item.prefill ? (
              <div
                key={`${item.workDate}-${item.exceptionType}`}
                role="alert"
                className="flex flex-col gap-3 rounded-card border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 shadow-card sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <AlertTriangle className="size-4 shrink-0 text-amber-600" />
                    <span className="font-semibold">Gợi ý gửi đơn duyệt công</span>
                    <Badge tone="amber">
                      Lần {item.failureCount}/{item.threshold}
                    </Badge>
                    <Badge tone="neutral">{ATTENDANCE_INCIDENT_LABELS[item.exceptionType]}</Badge>
                  </div>
                  <p className="text-sm text-amber-900">
                    Bạn đã thử chấm công {item.failureCount} lần không thành công hôm nay do{' '}
                    <span className="font-medium">
                      {ATTENDANCE_INCIDENT_LABELS[item.exceptionType].toLowerCase()}
                    </span>
                    . Hệ thống đã điền sẵn thông tin để bạn kiểm tra và bấm Gửi phiếu.
                  </p>
                </div>
                <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto sm:flex-row">
                  <Button
                    type="button"
                    className="min-h-11 w-full sm:w-auto"
                    onClick={() => openIncidentApproval(item.prefill!)}
                  >
                    <FilePenLine className="size-4" /> Mở đơn duyệt
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11 w-full sm:w-auto"
                    onClick={() => setPunchOpen(true)}
                  >
                    <RefreshCw className="size-4" /> Thử lại
                  </Button>
                </div>
              </div>
            ) : null,
          )}
        </div>
      ) : null}

      {me && !me.enrolled && (
        <div className="flex flex-col gap-3 rounded-card border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <span className="font-medium">Chưa đăng ký khuôn mặt</span>
          <Button className="w-full shrink-0 sm:w-auto" onClick={() => setFaceEnrollOpen(true)}>
            <Fingerprint /> Đăng ký khuôn mặt
          </Button>
        </div>
      )}
      {employeeId && (
        <Dialog open={faceEnrollOpen} onOpenChange={(open) => setFaceEnrollOpen(open)}>
          <DialogContent className="left-0 top-0 h-[100dvh] max-h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 overflow-hidden rounded-none border-0 p-0 md:left-1/2 md:top-1/2 md:h-[min(88dvh,48rem)] md:max-h-[88dvh] md:w-[min(92vw,60rem)] md:max-w-[60rem] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:border">
            <DialogTitle className="sr-only">Đăng ký khuôn mặt chấm công</DialogTitle>
            <DialogDescription className="sr-only">
              Chụp dữ liệu khuôn mặt để kích hoạt chấm công tự động.
            </DialogDescription>
            {faceEnrollOpen && employeeId ? (
              <EnrollScanner
                employeeId={employeeId}
                onComplete={() => setFaceEnrollOpen(false)}
                onExit={() => setFaceEnrollOpen(false)}
              />
            ) : null}
          </DialogContent>
        </Dialog>
      )}

      <section className="min-w-0 rounded-card border border-border bg-card p-4 shadow-card sm:p-6">
        {/* Mobile history header + high-density cards (< md) */}
        <div className="space-y-3 md:hidden">
          <div className="flex items-center justify-between gap-2">
            <h2 className="truncate text-base font-semibold text-ink">Lịch sử</h2>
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
              <AttendanceExportDialog filters={historyQuery as AttendanceHistoryFilters} />
            </div>
          </div>

          {isLoadingHistory ? (
            <div className="space-y-2">
              <div className="h-20 animate-pulse rounded-xl bg-canvas" />
              <div className="h-20 animate-pulse rounded-xl bg-canvas" />
            </div>
          ) : myHistory?.length ? (
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {myHistory.slice(0, 30).map((record) => {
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
                    onClick={() => interactive && setDetailRecord(record)}
                    className="flex w-full min-w-0 items-start justify-between gap-3 px-3.5 py-3 text-left transition-colors active:bg-canvas disabled:opacity-75"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="whitespace-nowrap text-sm font-semibold tabular-nums text-ink">
                          {dateOf(record.workDate)}
                        </span>
                        <AttendanceStatusBadges
                          status={effective?.status ?? record.status}
                          isWrongShift={effective?.isWrongShift ?? record.isWrongShift}
                          isForgotCheckout={effective?.isForgotCheckout ?? record.isForgotCheckout}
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
                      <p className="truncate text-xs text-ink-muted">
                        {record.actual?.attendanceBranchName ||
                          record.attendanceBranchName ||
                          record.actual?.schedule?.name ||
                          record.manualWorkScheduleName ||
                          record.workScheduleName ||
                          'Chấm công'}
                      </p>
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
          ) : (
            <div className="rounded-xl bg-canvas/60 px-4 py-6 text-center text-sm text-ink-muted">
              Chưa có lịch sử chấm công
            </div>
          )}
        </div>

        {/* Desktop DataTable (>= md) */}
        <div className="hidden md:block">
          <DataTable
            columns={personalColumns}
            data={myHistory ?? []}
            loading={isLoadingHistory}
            searchable={false}
            pageSize={10}
            minTableWidth={0}
            tableId="attendance-personal-history"
            emptyTitle={'Ch\u01b0a c\u00f3 l\u1ecbch s\u1eed ch\u1ea5m c\u00f4ng'}
            onRowClick={(record) => {
              if (!record.isScheduledPlaceholder) setDetailRecord(record);
            }}
            toolbarContent={
              <>
                <div className="hidden w-full min-w-0 gap-2 lg:flex lg:w-auto lg:flex-wrap">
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
                    <Select
                      aria-label="Trạng thái duyệt"
                      value={filters.approvalStatus}
                      onChange={(event) =>
                        setFilters({
                          ...filters,
                          approvalStatus: event.target.value,
                        })
                      }
                    >
                      <option value="">Tất cả trạng thái duyệt</option>
                      <option value="PENDING">Chờ duyệt</option>
                      <option value="APPROVED">Đã duyệt</option>
                      <option value="REJECTED">Từ chối</option>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Select
                      aria-label="Chi nhánh"
                      value={filters.branchId}
                      onChange={(event) => setFilters({ ...filters, branchId: event.target.value })}
                    >
                      <option value="">T&#7845;t c&#7843; chi nh&#225;nh</option>
                      {branches?.map((branch) => (
                        <option key={branch.id} value={branch.id}>
                          {branch.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  {hasActiveFilters && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      className="h-11 w-11 justify-self-start"
                      aria-label={'B\u1ecf b\u1ed9 l\u1ecdc'}
                      title={'B\u1ecf b\u1ed9 l\u1ecdc'}
                      onClick={clearFilters}
                    >
                      <X />
                    </Button>
                  )}
                </div>
                <div className="ml-auto lg:hidden">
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
                </div>
                <AttendanceExportDialog filters={historyQuery as AttendanceHistoryFilters} />
              </>
            }
          />
        </div>
      </section>

      <Dialog open={filtersOpen} onOpenChange={setFiltersOpen}>
        <DialogContent className="max-w-[min(24rem,92vw)] p-5">
          <DialogTitle className="pr-10 !text-lg">Lọc lịch sử</DialogTitle>
          <DialogDescription className="sr-only">
            Chọn khoảng ngày, trạng thái và chi nhánh để lọc lịch sử chấm công.
          </DialogDescription>
          <div className="mt-4 space-y-3">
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
            <label className="block space-y-1 text-xs font-medium text-ink-muted">
              <span>Duyệt</span>
              <Select
                aria-label="Trạng thái duyệt"
                className="min-h-11"
                value={filters.approvalStatus}
                onChange={(event) =>
                  setFilters({
                    ...filters,
                    approvalStatus: event.target.value,
                  })
                }
              >
                <option value="">Tất cả</option>
                <option value="PENDING">Chờ duyệt</option>
                <option value="APPROVED">Đã duyệt</option>
                <option value="REJECTED">Từ chối</option>
              </Select>
            </label>
            <label className="block space-y-1 text-xs font-medium text-ink-muted">
              <span>Chi nhánh</span>
              <Select
                aria-label="Chi nhánh"
                className="min-h-11"
                value={filters.branchId}
                onChange={(event) => setFilters({ ...filters, branchId: event.target.value })}
              >
                <option value="">Tất cả chi nhánh</option>
                {branches?.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            </label>
            <div className="flex items-center justify-end gap-2 pt-2">
              {hasActiveFilters ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11"
                  onClick={clearFilters}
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
        record={detailRecord}
        onOpenChange={(open) => !open && setDetailRecord(null)}
        canManageAttendance={false}
        onRequestCorrection={
          canCreateAttendance && employeeId
            ? (record) => openCorrectionApproval(record.workDate.slice(0, 10))
            : undefined
        }
      />
    </div>
  );
}

function AbsensiPageContent() {
  const searchParams = useSearchParams();
  return searchParams.get('mode') === 'history' ? <LegacyHistoryRedirect /> : <PersonalView />;
}

export default function AbsensiPage() {
  return (
    <Suspense fallback={<AttendancePageSkeleton />}>
      <AbsensiPageContent />
    </Suspense>
  );
}
