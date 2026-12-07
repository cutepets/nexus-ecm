"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import {
  AlertTriangle,
  FilePenLine,
  Filter,
  Fingerprint,
  RefreshCw,
  X,
} from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable } from "@/components/shared/data-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useAuthStore } from "@/stores/auth-store";
import { vnTodayIso } from "@/lib/vn-time";
import { WorkApprovalRequestDialog } from "@/features/approvals/work-approval-request-dialog";
import { useBranches } from "@/features/settings/api";
import {
  findPreferredAttendanceLocation,
  getAttendanceLocation,
  type AttendanceLocationFix,
  type PreferredAttendanceLocation,
} from "@/features/attendance/attendance-location";
import {
  useAttendanceHistory,
  type AttendanceHistoryFilters,
  useAttendanceIncidentStatus,
  useAttendanceList,
  useEligibleLocations,
  useMyAttendanceSummary,
  type AttendanceRecord,
} from "@/features/attendance/api";
import {
  ATTENDANCE_INCIDENT_LABELS,
  getEmployeeIncidentSuggestions,
  syncBackendIncidentStatus,
  type AttendanceIncidentCounterResult,
  type AttendanceIncidentPrefill,
} from "@/features/attendance/incident-suggestion";
import { AttendanceExportDialog } from "@/features/attendance/attendance-export-dialog";
import {
  ApprovalStatus,
  AttendanceDayDialog,
  RECORD_COLUMNS,
  timeOf,
} from "@/features/attendance/attendance-day-dialog";

const ScannerLoading = () => (
  <div
    className="flex min-h-44 items-center justify-center text-sm text-ink-muted"
    role="status"
    aria-live="polite"
  >
    Đang tải bộ quét camera…
  </div>
);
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
  () =>
    import("@/features/attendance/check-scanner").then(
      (module) => module.CheckScanner,
    ),
  { ssr: false, loading: ScannerLoading },
);
const ManualAttendanceDialog = dynamic(
  () =>
    import("@/features/attendance/manual-attendance-dialog").then(
      (module) => module.ManualAttendanceDialog,
    ),
  { ssr: false, loading: ManualAttendanceLoading },
);
const EnrollScanner = dynamic(
  () =>
    import("@/features/attendance/enroll-scanner").then(
      (module) => module.EnrollScanner,
    ),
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
  const { data: eligibleLocations } = useEligibleLocations(employeeId ?? "");
  const { data: summary } = useMyAttendanceSummary();
  const latest = summary?.today?.sessions.at(-1);
  const derivedKind: "check-in" | "check-out" =
    !latest || latest.checkOutAt ? "check-in" : "check-out";
  const [lockedKind, setLockedKind] = useState<"check-in" | "check-out" | null>(
    null,
  );
  const kind = lockedKind ?? derivedKind;
  const [preflightCoords, setPreflightCoords] =
    useState<AttendanceLocationFix | null>(null);
  const locationRequestRef = useRef<{
    employeeId: string;
    promise: Promise<AttendanceLocationFix>;
  } | null>(null);
  const [mode, setMode] = useState<"camera" | "manual">("camera");
  const [receiptVisible, setReceiptVisible] = useState(false);
  const [manualSession, setManualSession] = useState<{
    photo?: string;
    coords: { lat: number; lng: number; accuracyMeters: number } | null;
    exceptionType:
      | "GPS_UNAVAILABLE"
      | "GPS_PERMISSION_DENIED"
      | "OUTSIDE_GEOFENCE"
      | "CAMERA_PERMISSION_DENIED"
      | "FACE_UNRECOGNIZED";
  } | null>(null);

  useEffect(() => {
    if (!employeeId) return;
    const existingRequest = locationRequestRef.current;
    const request =
      existingRequest?.employeeId === employeeId
        ? existingRequest.promise
        : getAttendanceLocation(true);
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
  }, [employeeId]);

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
    setLockedKind(null);
    setMode("camera");
    setReceiptVisible(false);
    setManualSession(null);
  }, [derivedKind, open]);

  const closePunch = () => {
    setMode("camera");
    setReceiptVisible(false);
    setManualSession(null);
    onOpenChange(false);
  };

  return (
    <>
      <Dialog
        open={open && mode === "camera"}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closePunch();
        }}
      >
        <DialogContent
          className={
            receiptVisible
              ? "w-[calc(100vw-2rem)] max-w-md rounded-card border border-emerald-200 bg-emerald-50 p-0 shadow-card-hover"
              : "left-0 top-0 h-[100dvh] max-h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 overflow-hidden rounded-none border-0 p-0 md:left-1/2 md:top-1/2 md:h-[min(88dvh,48rem)] md:max-h-[88dvh] md:w-[min(92vw,60rem)] md:max-w-[60rem] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:border"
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
                setMode("manual");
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
      {employeeId && open && mode === "manual" ? (
        <ManualAttendanceDialog
          open
          employeeId={employeeId}
          kind={kind}
          initialPhoto={manualSession?.photo}
          coords={manualSession?.coords ?? null}
          exceptionType={manualSession?.exceptionType ?? "FACE_UNRECOGNIZED"}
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
    target.set("view", "daily");
    searchParams.forEach((value, key) => {
      if (key === "mode" || key === "view") return;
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
  const { data: me } = useMyAttendanceSummary();
  const { data: branches } = useBranches();
  const employeeId = useAuthStore((state) => state.user?.employeeId);
  const [filters, setFilters] = useState({
    from: "",
    to: "",
    branchId: "",
    status: "",
    approvalStatus: "",
  });
  const hasActiveFilters = Object.values(filters).some(Boolean);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [detailRecord, setDetailRecord] = useState<AttendanceRecord | null>(
    null,
  );
  const historyQuery = useMemo(
    () => ({
      ...(employeeId ? { employeeId } : {}),
      ...(filters.branchId ? { branchId: filters.branchId } : {}),
      ...(filters.from ? { from: filters.from } : {}),
      ...(filters.to ? { to: filters.to } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.approvalStatus
        ? {
            approvalStatus: filters.approvalStatus as
              | "APPROVED"
              | "PENDING"
              | "REJECTED",
          }
        : {}),
    }),
    [employeeId, filters],
  );
  const { data: myHistory, isLoading: isLoadingHistory } =
    useAttendanceHistory(historyQuery);
  const personalColumns = useMemo<ColumnDef<AttendanceRecord>[]>(
    () => RECORD_COLUMNS,
    [],
  );
  const [punchOpen, setPunchOpen] = useState(false);
  const [workApprovalOpen, setWorkApprovalOpen] = useState(false);
  const [incidentPrefill, setIncidentPrefill] =
    useState<AttendanceIncidentPrefill | null>(null);
  const [incidentSuggestions, setIncidentSuggestions] = useState<
    AttendanceIncidentCounterResult[]
  >([]);
  const [faceEnrollOpen, setFaceEnrollOpen] = useState(false);
  const canCreateAttendance = useAuthStore((state) =>
    state.hasPermission("attendance:create"),
  );
  const canReadAttendance = useAuthStore((state) =>
    state.hasPermission("attendance:read"),
  );
  const canCreateLeave = useAuthStore((state) =>
    state.hasPermission("leave:create"),
  );
  const todayKey = vnTodayIso();
  const { data: todayRecords } = useAttendanceList(
    todayKey,
    Boolean(employeeId),
  );
  const {
    data: backendIncidentStatus,
    refetch: refetchIncidentStatus,
  } = useAttendanceIncidentStatus(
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

  const openIncidentApproval = useCallback(
    (prefill: AttendanceIncidentPrefill) => {
      setPunchOpen(false);
      setIncidentPrefill(prefill);
      setWorkApprovalOpen(true);
    },
    [],
  );

  const todayRecord = todayRecords?.[0];
  const today = me?.today;
  const attendanceStatus = todayRecord?.status ?? today?.status;
  const sessionCount =
    todayRecord?.sessions?.length ?? today?.sessions.length ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader title="Chấm công của tôi" />

      <div className="flex min-w-0 flex-col gap-4 rounded-card border border-border bg-card p-4 shadow-card sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="min-w-0 flex-1">
          <div className="text-sm text-ink-muted">Trạng thái hôm nay</div>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {attendanceStatus ? (
              <>
                {attendanceStatus === "NOT_ARRIVED" ? (
                  <Badge tone="neutral">Chưa đến</Badge>
                ) : (
                  <StatusBadge status={attendanceStatus} />
                )}
                <ApprovalStatus status={today?.approvalDisplayStatus} />
              </>
            ) : (
              <Badge tone="neutral">Chưa chấm vào</Badge>
            )}
            <span className="min-w-0 text-sm text-ink-subtle">
              Checkin {timeOf(today?.checkInAt)} · Checkout cuối{" "}
              {timeOf(today?.checkOutAt)}
              {sessionCount ? ` · ${sessionCount} phiên` : ""}
            </span>
          </div>
        </div>
        <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto sm:flex-row">
          {(canCreateAttendance || canCreateLeave) && employeeId ? (
            <Button
              type="button"
              variant="secondary"
              className="min-h-11 w-full sm:w-auto"
              onClick={() => {
                setIncidentPrefill(null);
                setWorkApprovalOpen(true);
              }}
            >
              <FilePenLine /> Xin duyệt công
            </Button>
          ) : null}
          <Button
            className="min-h-11 w-full sm:w-auto"
            onClick={() => setPunchOpen(true)}
          >
            <Fingerprint /> Chấm công
          </Button>
        </div>
      </div>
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
          if (!nextOpen) setIncidentPrefill(null);
        }}
        defaultType={canCreateAttendance ? "MISSED_PUNCH" : "LEAVE"}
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
                    <span className="font-semibold">
                      Gợi ý gửi đơn duyệt công
                    </span>
                    <Badge tone="amber">
                      Lần {item.failureCount}/{item.threshold}
                    </Badge>
                    <Badge tone="neutral">
                      {ATTENDANCE_INCIDENT_LABELS[item.exceptionType]}
                    </Badge>
                  </div>
                  <p className="text-sm text-amber-900">
                    Bạn đã thử chấm công {item.failureCount} lần không thành
                    công hôm nay do{" "}
                    <span className="font-medium">
                      {ATTENDANCE_INCIDENT_LABELS[
                        item.exceptionType
                      ].toLowerCase()}
                    </span>
                    . Hệ thống đã điền sẵn thông tin để bạn kiểm tra và bấm Gửi
                    phiếu.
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
          <Button
            className="w-full shrink-0 sm:w-auto"
            onClick={() => setFaceEnrollOpen(true)}
          >
            <Fingerprint /> Đăng ký khuôn mặt
          </Button>
        </div>
      )}
      {employeeId && (
        <Dialog
          open={faceEnrollOpen && !me?.enrolled}
          onOpenChange={(open) => setFaceEnrollOpen(open)}
        >
          <DialogContent className="left-0 top-0 h-[100dvh] max-h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 overflow-hidden rounded-none border-0 p-0 md:left-1/2 md:top-1/2 md:h-[min(88dvh,48rem)] md:max-h-[88dvh] md:w-[min(92vw,60rem)] md:max-w-[60rem] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:border">
            <DialogTitle className="sr-only">
              Đăng ký khuôn mặt chấm công
            </DialogTitle>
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

      <section className="rounded-card border border-border bg-card p-4 shadow-card sm:p-6">
        <DataTable
          columns={personalColumns}
          data={myHistory ?? []}
          loading={isLoadingHistory}
          searchable={false}
          pageSize={10}
          minTableWidth={0}
          tableId="attendance-personal-history"
          emptyTitle={"Ch\u01b0a c\u00f3 l\u1ecbch s\u1eed ch\u1ea5m c\u00f4ng"}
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
                    onChange={(event) =>
                      setFilters({ ...filters, from: event.target.value })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Input
                    type="date"
                    aria-label="Đến ngày"
                    value={filters.to}
                    onChange={(event) =>
                      setFilters({ ...filters, to: event.target.value })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Select
                    aria-label="Trạng thái"
                    value={filters.status}
                    onChange={(event) =>
                      setFilters({ ...filters, status: event.target.value })
                    }
                  >
                    <option value="">Tất cả trạng thái</option>
                    <option value="PRESENT">Có mặt</option>
                    <option value="LATE">Đi muộn</option>
                    <option value="NOT_ARRIVED">Chưa đến</option>
                    <option value="ABSENT">Vắng mặt</option>
                    <option value="LEAVE">Nghỉ phép</option>
                    <option value="PERMIT">Nghỉ có phép</option>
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
                    onChange={(event) =>
                      setFilters({ ...filters, branchId: event.target.value })
                    }
                  >
                    <option value="">T&#7845;t c&#7843; chi nh&#225;nh</option>
                    {branches
                      ?.filter((branch) => branch.isActive)
                      .map((branch) => (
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
                    aria-label={"B\u1ecf b\u1ed9 l\u1ecdc"}
                    title={"B\u1ecf b\u1ed9 l\u1ecdc"}
                    onClick={() =>
                      setFilters({
                        from: "",
                        to: "",
                        branchId: "",
                        status: "",
                        approvalStatus: "",
                      })
                    }
                  >
                    <X />
                  </Button>
                )}
              </div>
              <div className="relative ml-auto lg:hidden">
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11 bg-card"
                  aria-expanded={filtersOpen}
                  onClick={() => setFiltersOpen((open) => !open)}
                >
                  <Filter className="size-4" /> Lọc
                  {hasActiveFilters ? (
                    <span
                      className="ml-1 inline-flex size-2 rounded-full bg-primary"
                      aria-label="Đang áp dụng bộ lọc"
                    />
                  ) : null}
                </Button>
                {filtersOpen ? (
                  <div className="absolute right-0 top-full z-50 mt-2 grid w-[min(22rem,calc(100vw-2rem))] grid-cols-1 gap-3 rounded-2xl border border-border bg-card p-3 shadow-xl">
                    <Input
                      type="date"
                      aria-label="Từ ngày"
                      value={filters.from}
                      onChange={(event) =>
                        setFilters({ ...filters, from: event.target.value })
                      }
                    />
                    <Input
                      type="date"
                      aria-label="Đến ngày"
                      value={filters.to}
                      onChange={(event) =>
                        setFilters({ ...filters, to: event.target.value })
                      }
                    />
                    <Select
                      aria-label="Trạng thái"
                      value={filters.status}
                      onChange={(event) =>
                        setFilters({ ...filters, status: event.target.value })
                      }
                    >
                      <option value="">Tất cả trạng thái</option>
                      <option value="PRESENT">Có mặt</option>
                      <option value="LATE">Đi muộn</option>
                      <option value="NOT_ARRIVED">Chưa đến</option>
                      <option value="ABSENT">Vắng mặt</option>
                      <option value="LEAVE">Nghỉ phép</option>
                      <option value="PERMIT">Nghỉ có phép</option>
                    </Select>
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
                    <Select
                      aria-label="Chi nhánh"
                      value={filters.branchId}
                      onChange={(event) =>
                        setFilters({ ...filters, branchId: event.target.value })
                      }
                    >
                      <option value="">Tất cả chi nhánh</option>
                      {branches
                        ?.filter((branch) => branch.isActive)
                        .map((branch) => (
                          <option key={branch.id} value={branch.id}>
                            {branch.name}
                          </option>
                        ))}
                    </Select>
                    {hasActiveFilters ? (
                      <Button
                        type="button"
                        variant="secondary"
                        className="justify-self-start"
                        onClick={() =>
                          setFilters({
                            from: "",
                            to: "",
                            branchId: "",
                            status: "",
                            approvalStatus: "",
                          })
                        }
                      >
                        Bỏ bộ lọc
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <AttendanceExportDialog
                filters={historyQuery as AttendanceHistoryFilters}
              />
            </>
          }
        />
      </section>
      <AttendanceDayDialog
        record={detailRecord}
        onOpenChange={(open) => !open && setDetailRecord(null)}
        canManageAttendance={false}
      />
    </div>
  );
}

function AbsensiPageContent() {
  const searchParams = useSearchParams();
  return searchParams.get("mode") === "history" ? (
    <LegacyHistoryRedirect />
  ) : (
    <PersonalView />
  );
}

export default function AbsensiPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-48 items-center justify-center text-sm text-ink-muted">
          Đang tải chấm công…
        </div>
      }
    >
      <AbsensiPageContent />
    </Suspense>
  );
}
