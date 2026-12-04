"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { FilePenLine, Filter, Fingerprint, Pencil, Trash2, X } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable } from "@/components/shared/data-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuthStore } from "@/stores/auth-store";
import { formatCurrency } from "@/lib/utils";
import {
  formatVnDate,
  formatVnDateTime,
  formatVnTime,
  vnTodayIso,
} from "@/lib/vn-time";
import { api } from "@/lib/api-client";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import {
  ApprovalRequestDialog,
  type ApprovalRequest,
} from "@/features/approvals/approval-request-dialog";
import {
  CorrectionRequestDialog,
  CreateCorrectionDialog,
} from "@/features/approvals/correction-request-dialog";
import { useEmployees } from "@/features/employees/api";
import { useBranches } from "@/features/settings/api";
import {
  findPreferredAttendanceLocation,
  getAttendanceLocation,
  type AttendanceLocationFix,
  type PreferredAttendanceLocation,
} from "@/features/attendance/attendance-location";
import {
  useAttendanceCorrectionRequests,
  useAttendanceHistory,
  type AttendanceCorrectionRequest,
  type AttendanceHistoryFilters,
  useAttendanceList,
  useAttendanceDetail,
  useEligibleLocations,
  useManualAttendanceWorkSchedules,
  useMyAttendanceSummary,
  useReviewAttendanceApproval,
  useDeleteAttendanceApprovalRequest,
  useUpdateAttendanceAdjustment,
  useUpdateAttendanceSession,
  useDeleteAttendanceSession,
  useCreateAttendanceSession,
  type AttendanceRecord,
} from "@/features/attendance/api";
import { AttendanceExportDialog } from "@/features/attendance/attendance-export-dialog";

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

function timeOf(v?: string | null) {
  return formatVnTime(v);
}

function dateOf(v: string) {
  return formatVnDate(v);
}

function inputTimeOf(v?: string | null) {
  if (v && /^\d{2}:\d{2}$/.test(v)) return v;
  return v
    ? new Date(v).toLocaleTimeString("en-GB", {
        timeZone: "Asia/Ho_Chi_Minh",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "";
}

function ApprovalStatus({
  status,
}: {
  status: AttendanceRecord["approvalDisplayStatus"];
}) {
  if (!status) return null;
  return <StatusBadge status={status} />;
}

function sessionTime(
  record: AttendanceRecord,
  sequence: number,
  kind: "in" | "out",
) {
  const session = record.sessions?.find((item) => item.sequence === sequence);
  return timeOf(kind === "in" ? session?.checkInAt : session?.checkOutAt);
}

function duration(minutes?: number) {
  if (minutes == null) return "";
  return `${new Intl.NumberFormat("vi-VN", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(minutes / 60)}`;
}

function timeInputOf(value?: string | null) {
  return value
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Ho_Chi_Minh",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      }).format(new Date(value))
    : "";
}

function isValidTimeInput(value: string) {
  const match = /^(\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (!match) return false;
  const [, hour, minute, second] = match.map(Number);
  return hour <= 23 && minute <= 59 && second <= 59;
}

function formatTimeInput(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 6);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}:${digits.slice(2)}`;
  return `${digits.slice(0, 2)}:${digits.slice(2, 4)}:${digits.slice(4)}`;
}

function attendanceDateTimeToIso(workDate: string, time: string) {
  if (/^\d{2}:\d{2}$/.test(time)) time = `${time}:00`;
  if (!isValidTimeInput(time)) throw new RangeError("Giờ phải đúng định dạng HH:mm:ss");
  const [year, month, day] = workDate.slice(0, 10).split("-").map(Number);
  const [hour, minute, second] = time.split(":").map(Number);
  const desiredUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(desiredUtc));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((item) => item.type === type)?.value);
  const representedUtc = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  );
  return new Date(desiredUtc - (representedUtc - desiredUtc)).toISOString();
}

function formatMoney(value?: number | null) {
  return formatCurrency(value ?? 0);
}

function moneyValue(value: string) {
  const digits = value.replace(/\D/g, "");
  return digits ? Number(digits) : undefined;
}

function dateTimeOf(value?: string | null) {
  return formatVnDateTime(value);
}

function AuditThumbnail({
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
  photoType: "checkIn" | "checkOut";
}) {
  const [open, setOpen] = useState(false);
  const [freshSrc, setFreshSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!src) return null;

  const loadFullImage = async () => {
    setOpen(true);
    setLoading(true);
    setFailed(false);
    try {
      // Attendance list URLs expire after five minutes. Refresh on demand so an older page still opens the image.
      const { data } = await api.get<AttendanceRecord[]>("/attendance", {
        params: { date: workDate.slice(0, 10), employeeId },
      });
      const session = data
        .find((record) => record.id === attendanceId)
        ?.sessions?.find((item) => item.sequence === sequence);
      const url =
        photoType === "checkIn"
          ? session?.checkInPhoto
          : session?.checkOutPhoto;
      if (!url) throw new Error("Attendance photo is unavailable");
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
        title="Bấm để mở ảnh"
        aria-label={`Mở ${alt}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- signed audit URLs must bypass the Next optimizer. */}
        <img
          src={src}
          alt={alt}
          width={44}
          height={44}
          className="size-11 rounded-lg border border-border object-cover"
        />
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
            <div className="flex min-h-48 flex-col items-center justify-center gap-3 text-sm text-ink-muted">
              <p>Không thể tải ảnh chấm công.</p>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void loadFullImage()}
              >
                Thử lại
              </Button>
            </div>
          ) : freshSrc ? (
            // eslint-disable-next-line @next/next/no-img-element -- signed audit URLs must bypass the Next optimizer.
            <img
              src={freshSrc}
              alt={alt}
              className="max-h-[75vh] w-full rounded-lg object-contain"
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
const RECORD_COLUMNS: ColumnDef<AttendanceRecord>[] = [
  {
    id: "workDate",
    header: "Ngày",
    size: 95,
    cell: ({ row }) => dateOf(row.original.workDate),
  },
  {
    accessorKey: "employee",
    header: "Nhân viên",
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
        <div className="text-xs text-ink-subtle">
          {row.original.employee.employeeNo}
        </div>
      </div>
    ),
  },
  {
    id: "session1",
    header: "Ca 1",
    size: 140,
    cell: ({ row }) => {
      const session = row.original.sessions?.find(
        (item) => item.sequence === 1,
      );
      return (
        <div className="flex min-w-64 items-center gap-2">
          <div className="grid shrink-0 gap-1 whitespace-nowrap">
            <span>In: {sessionTime(row.original, 1, "in")}</span>
            <span>Out: {sessionTime(row.original, 1, "out")}</span>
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
    id: "session2",
    header: "Ca 2",
    size: 180,
    cell: ({ row }) => {
      const session = row.original.sessions?.find(
        (item) => item.sequence === 2,
      );
      return (
        <div className="flex min-w-64 items-center gap-2">
          <div className="grid shrink-0 gap-1 whitespace-nowrap">
            <span>In: {sessionTime(row.original, 2, "in")}</span>
            <span>Out: {sessionTime(row.original, 2, "out")}</span>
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
    id: "branch",
    header: "Chi nhánh",
    size: 105,
    cell: ({ row }) => row.original.attendanceBranchName ?? "",
  },
  {
    id: "schedule",
    header: "Ca làm",
    size: 130,
    cell: ({ row }) => (
      <div className="grid gap-1">
        <span>{row.original.workScheduleName ?? ""}</span>
        {row.original.workScheduleTimes?.length ? (
          <span className="text-xs text-ink-muted">
            {row.original.workScheduleTimes.join(" · ")}
          </span>
        ) : null}
        {row.original.exceptionType === "WRONG_SCHEDULE" && (
          <span className="text-xs font-medium text-amber-700">Sai lịch</span>
        )}
      </div>
    ),
  },
  {
    id: "totalHours",
    header: "Tổng giờ",
    size: 70,
    cell: ({ row }) => duration(row.original.totalMinutes),
  },
  {
    id: "late",
    header: "Muộn",
    size: 90,
    cell: ({ row }) => (
      <div className="grid justify-items-center gap-1 text-center">
        <span>
          {row.original.lateMinutes == null
            ? ""
            : `${row.original.lateMinutes}p`}
        </span>
        <span className="text-sm text-ink-muted">
          {row.original.latePenalty == null
            ? ""
            : formatCurrency(row.original.latePenalty)}
        </span>
      </div>
    ),
  },
  {
    accessorKey: "matchScore",
    header: "Độ khớp",
    size: 70,
    cell: ({ row }) =>
      row.original.matchScore != null
        ? `${Math.round(row.original.matchScore * 100)}%`
        : "",
  },
  {
    accessorKey: "status",
    header: "Trạng thái",
    size: 90,
    cell: ({ row }) =>
      row.original.status === "NOT_ARRIVED" ? (
        <Badge tone="neutral">Chưa đến</Badge>
      ) : (
        <StatusBadge status={row.original.status} />
      ),
  },
  {
    accessorKey: "approvalDisplayStatus",
    header: "Phê duyệt",
    size: 120,
    cell: ({ row }) => {
      const record = row.original;
      const items = record.approvalItems ?? [];
      const reason =
        items[0]?.type ?? record.approvalReasons?.[0] ?? record.exceptionType;
      const approvalLabel =
        record.approvalCorrectionReason ||
        (reason ? (approvalReasonLabel[reason] ?? reason) : "");
      return (
        <div className="grid justify-items-center gap-1 text-center">
          <span>{approvalLabel}</span>
          {items[0] && !record.approvalCorrectionReason ? (
            <StatusBadge status={items[0].decision} />
          ) : (
            <ApprovalStatus
              status={
                record.approvalDisplayStatus ??
                (reason || record.approvalRequestNote
                  ? record.approvalStatus
                  : null)
              }
            />
          )}
        </div>
      );
    },
  },
];

const COMPANY_HISTORY_COLUMNS = RECORD_COLUMNS.filter(
  (column) => column.id !== "workDate",
);

type AttendanceSessionTableRow = { id: string; record: AttendanceRecord };

const SESSION_DETAIL_COLUMNS: ColumnDef<AttendanceSessionTableRow>[] = [
  {
    id: "in1",
    header: "In 1",
    cell: ({ row }) => sessionTime(row.original.record, 1, "in"),
  },
  {
    id: "in1Photo",
    header: "Ảnh In 1",
    cell: ({ row }) => (
      <PunchPhotoThumbnail
        label="Ảnh In 1"
        src={
          row.original.record.sessions?.find(
            (session) => session.sequence === 1,
          )?.checkInPhoto
        }
      />
    ),
  },
  {
    id: "out1",
    header: "Out 1",
    cell: ({ row }) => sessionTime(row.original.record, 1, "out"),
  },
  {
    id: "out1Photo",
    header: "Ảnh Out 1",
    cell: ({ row }) => (
      <PunchPhotoThumbnail
        label="Ảnh Out 1"
        src={
          row.original.record.sessions?.find(
            (session) => session.sequence === 1,
          )?.checkOutPhoto
        }
      />
    ),
  },
  {
    id: "in2",
    header: "In 2",
    cell: ({ row }) => sessionTime(row.original.record, 2, "in"),
  },
  {
    id: "in2Photo",
    header: "Ảnh In 2",
    cell: ({ row }) => (
      <PunchPhotoThumbnail
        label="Ảnh In 2"
        src={
          row.original.record.sessions?.find(
            (session) => session.sequence === 2,
          )?.checkInPhoto
        }
      />
    ),
  },
  {
    id: "out2",
    header: "Out 2",
    cell: ({ row }) => sessionTime(row.original.record, 2, "out"),
  },
  {
    id: "out2Photo",
    header: "Ảnh Out 2",
    cell: ({ row }) => (
      <PunchPhotoThumbnail
        label="Ảnh Out 2"
        src={
          row.original.record.sessions?.find(
            (session) => session.sequence === 2,
          )?.checkOutPhoto
        }
      />
    ),
  },
];

/** Attendance capture is always scoped to the logged-in account. */
function PunchCameraDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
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
  const [manualSession, setManualSession] = useState<{
    photo?: string;
    coords: { lat: number; lng: number; accuracyMeters: number } | null;
    exceptionType: "GPS_UNAVAILABLE" | "GPS_PERMISSION_DENIED" | "OUTSIDE_GEOFENCE" | "CAMERA_PERMISSION_DENIED" | "FACE_UNRECOGNIZED";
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
    setManualSession(null);
  }, [derivedKind, open]);

  const closePunch = () => {
    setMode("camera");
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
        <DialogContent className="left-0 top-0 h-[100dvh] max-h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 overflow-hidden rounded-none border-0 p-0 md:left-1/2 md:top-1/2 md:h-[min(88dvh,48rem)] md:max-h-[88dvh] md:w-[min(92vw,60rem)] md:max-w-[60rem] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:border">
          <DialogTitle className="sr-only">Chấm công cá nhân</DialogTitle>
          {employeeId ? (
            <CheckScanner
              key={`${employeeId}-${kind}`}
              kind={kind}
              approvalEmployeeId={employeeId}
              initialLocation={preflightCoords}
              preflightLocation={preflightLocation}
              onPunchCompleted={closePunch}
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

function PunchPhotoThumbnail({
  src,
  label,
}: {
  src?: string | null;
  label: string;
}) {
  if (!src) return null;
  return (
    <span className="group relative inline-flex">
      {/* Presigned audit image URLs cannot use the static Next image optimizer. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={label}
        className="size-8 rounded-md border border-border object-cover"
      />
      <span className="pointer-events-none absolute left-0 top-10 z-50 hidden w-48 rounded-lg border border-border bg-card p-1 shadow-xl group-hover:block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={label}
          className="aspect-[3/4] w-full rounded-md object-cover"
        />
      </span>
    </span>
  );
}

function ConfirmDeleteDialog({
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
          <Button
            type="button"
            variant="secondary"
            onClick={() => onOpenChange(false)}
          >
            Hủy
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={pending}
            onClick={onConfirm}
          >
            {pending ? "Đang xóa…" : "Xóa"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AttendanceDayDialog({
  record: incomingRecord,
  onOpenChange,
  reviewMode = false,
  manageMode = false,
  canManageAttendance = false,
}: {
  record: AttendanceRecord | null;
  onOpenChange: (open: boolean) => void;
  reviewMode?: boolean;
  manageMode?: boolean;
  canManageAttendance?: boolean;
}) {
  const [record, setRecord] = useState<AttendanceRecord | null>(incomingRecord);
  const canReviewAttendance = useAuthStore((state) =>
    state.hasPermission("attendance:review"),
  );
  const hasApprovedLateArrival = Boolean(
    record?.latePenaltyWaived ||
    record?.approvalItems?.some(
      (item) => item.type === "LATE_ARRIVAL" && item.decision === "APPROVED",
    ),
  );
  const updateAdjustment = useUpdateAttendanceAdjustment();
  const updateSession = useUpdateAttendanceSession();
  const deleteSession = useDeleteAttendanceSession();
  const createSession = useCreateAttendanceSession();
  const { data: schedules } = useManualAttendanceWorkSchedules(
    manageMode || canManageAttendance,
  );
  const { data: eligibleLocations } = useEligibleLocations(record?.employee.id ?? "");
  const [editingRecord, setEditingRecord] = useState(false);
  const [scheduleId, setScheduleId] = useState("");
  const [manualScheduleTimes, setManualScheduleTimes] = useState({
    startTime: "",
    endTime: "",
    secondStartTime: "",
    secondEndTime: "",
  });
  const [latePenalty, setLatePenalty] = useState("");
  const [reward, setReward] = useState("");
  const [latePenaltyWaived, setLatePenaltyWaived] = useState(false);
  const [sessionEdits, setSessionEdits] = useState<
    Record<string, {
      checkInAt?: string;
      checkOutAt?: string;
      checkInLocationId?: string;
      checkOutLocationId?: string;
    }>
  >({});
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
  const [selectedCorrection, setSelectedCorrection] =
    useState<AttendanceCorrectionRequest | null>(null);
  const { data: dayCorrections } = useAttendanceCorrectionRequests(
    record?.id ?? "",
  );
  useEffect(() => {
    setRecord(incomingRecord);
    setEditingRecord(false);
    setSessionEdits({});
    setNewSession(null);
    setScheduleId("");
    setLatePenaltyWaived(incomingRecord?.latePenaltyWaived ?? false);
    setManualScheduleTimes(
      incomingRecord?.manualScheduleTimes
        ? {
            startTime: incomingRecord.manualScheduleTimes.startTime,
            endTime: incomingRecord.manualScheduleTimes.endTime,
            secondStartTime: incomingRecord.manualScheduleTimes.secondStartTime ?? "",
            secondEndTime: incomingRecord.manualScheduleTimes.secondEndTime ?? "",
          }
        : {
        startTime: "",
        endTime: "",
        secondStartTime: "",
        secondEndTime: "",
          },
    );
  }, [incomingRecord]);
  const cancelEdit = () => {
    setEditingRecord(false);
    setScheduleId("");
    setLatePenalty("");
    setReward("");
    setLatePenaltyWaived(record?.latePenaltyWaived ?? false);
    setSessionEdits({});
    setNewSession(null);
    setManualScheduleTimes({
      startTime: "",
      endTime: "",
      secondStartTime: "",
      secondEndTime: "",
    });
  };
  const saveRecord = () => {
    if (!record) return;
    const hasSecondManualSession = Boolean(
      manualScheduleTimes.secondStartTime || manualScheduleTimes.secondEndTime,
    );
    if (
      scheduleId === "MANUAL" &&
      (!manualScheduleTimes.startTime ||
        !manualScheduleTimes.endTime ||
        (hasSecondManualSession &&
          (!manualScheduleTimes.secondStartTime ||
            !manualScheduleTimes.secondEndTime)))
    )
      return;
    if (
      scheduleId ||
      latePenalty ||
      reward ||
      latePenaltyWaived !== (record.latePenaltyWaived ?? false) ||
      Object.values(sessionEdits).some(
        (edit) =>
          edit.checkInLocationId !== undefined ||
          edit.checkOutLocationId !== undefined,
      )
    )
      updateAdjustment.mutate(
        {
          id: record.id,
          ...(scheduleId === "MANUAL"
            ? {
                manualScheduleTimes: {
                  startTime: manualScheduleTimes.startTime,
                  endTime: manualScheduleTimes.endTime,
                  ...(manualScheduleTimes.secondStartTime &&
                  manualScheduleTimes.secondEndTime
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
          onSuccess: (updated) =>
            setRecord((current) =>
              current
                ? {
                    ...current,
                    ...updated,
                    ...(latePenaltyWaived
                      ? { lateMinutes: 0, latePenalty: 0 }
                      : {}),
                  }
                : current,
            ),
        },
      );
    Object.entries(sessionEdits).forEach(([sessionId, edit]) =>
      updateSession.mutate(
        {
          attendanceId: record.id,
          sessionId,
          ...(edit.checkInAt
            ? {
                checkInAt: attendanceDateTimeToIso(
                  record.workDate,
                  edit.checkInAt,
                ),
              }
            : {}),
          ...(edit.checkOutAt
            ? {
                checkOutAt: attendanceDateTimeToIso(
                  record.workDate,
                  edit.checkOutAt,
                ),
              }
            : {}),
          ...(edit.checkInLocationId !== undefined
            ? { checkInLocationId: edit.checkInLocationId || null }
            : {}),
          ...(edit.checkOutLocationId !== undefined
            ? { checkOutLocationId: edit.checkOutLocationId || null }
            : {}),
        },
        {
          onSuccess: (updated) =>
            setRecord((current) =>
              current
                ? {
                    ...current,
                    sessions: current.sessions?.map((session) =>
                      session.id === sessionId
                        ? {
                            ...session,
                            ...updated,
                            checkInLocation:
                              eligibleLocations?.find((location) => location.id === updated.checkInLocationId)?.branchName ?? null,
                            checkOutLocation:
                              eligibleLocations?.find((location) => location.id === updated.checkOutLocationId)?.branchName ?? null,
                            attendanceBranchName: [...new Set([
                              eligibleLocations?.find((location) => location.id === updated.checkInLocationId)?.branchName,
                              eligibleLocations?.find((location) => location.id === updated.checkOutLocationId)?.branchName,
                            ].filter((name): name is string => Boolean(name)))].join(", ") || null,
                          }
                        : session,
                    ),
                  }
                : current,
            ),
        },
      ),
    );
    if (newSession?.checkInAt)
      createSession.mutate(
        {
          attendanceId: record.id,
          checkInAt: attendanceDateTimeToIso(
            record.workDate,
            newSession.checkInAt,
          ),
          ...(newSession.checkOutAt
            ? {
                checkOutAt: attendanceDateTimeToIso(
                  record.workDate,
                  newSession.checkOutAt,
                ),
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
          onSuccess: (created) =>
            setRecord((current) =>
              current
                ? {
                    ...current,
                    sessions: [...(current.sessions ?? []), {
                      ...created,
                      checkInLocation: eligibleLocations?.find((location) => location.id === created.checkInLocationId)?.branchName ?? null,
                      checkOutLocation: eligibleLocations?.find((location) => location.id === created.checkOutLocationId)?.branchName ?? null,
                      attendanceBranchName: [...new Set([
                        eligibleLocations?.find((location) => location.id === created.checkInLocationId)?.branchName,
                        eligibleLocations?.find((location) => location.id === created.checkOutLocationId)?.branchName,
                      ].filter((name): name is string => Boolean(name)))].join(", ") || null,
                    }],
                  }
                : current,
            ),
        },
      );
    cancelEdit();
  };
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
              {record.employee.fullName} · Chấm công ngày{" "}
              {dateOf(record.workDate)}
            </DialogTitle>
            <div className="mt-5 space-y-4">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl border border-border bg-canvas/50 p-4 text-sm sm:grid-cols-4">
                <div>
                  <dt className="font-bold text-ink-muted">Trạng thái</dt>
                  <dd className="mt-1">
                    <StatusBadge status={record.status} />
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
                  <dd className="mt-1 font-medium">
                    {duration(record.totalMinutes)}
                  </dd>
                </div>
              </dl>
              <section className="rounded-xl border border-border bg-canvas/40 p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-bold text-ink">
                    {editingRecord
                      ? "Chỉnh sửa bản ghi chấm công"
                      : "Chi tiết bản ghi chấm công"}
                  </h3>
                  {editingRecord ? (
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={cancelEdit}
                      >
                        Hủy
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={
                          updateAdjustment.isPending ||
                          updateSession.isPending ||
                          createSession.isPending ||
                          Object.values(sessionEdits).some((edit) =>
                            [edit.checkInAt, edit.checkOutAt].some(
                              (time) => time !== undefined && !isValidTimeInput(time),
                            ),
                          ) ||
                          (Boolean(newSession) &&
                            (!isValidTimeInput(newSession?.checkInAt ?? "") ||
                              (Boolean(newSession?.checkOutAt) &&
                                !isValidTimeInput(newSession?.checkOutAt ?? "")))) ||
                          (scheduleId === "MANUAL" &&
                            (!manualScheduleTimes.startTime ||
                              !manualScheduleTimes.endTime ||
                              (Boolean(manualScheduleTimes.secondStartTime) !==
                                Boolean(manualScheduleTimes.secondEndTime))))
                        }
                        onClick={saveRecord}
                      >
                        Lưu
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        if (record.manualScheduleTimes) {
                          setScheduleId("MANUAL");
                          setManualScheduleTimes({
                            startTime: record.manualScheduleTimes.startTime,
                            endTime: record.manualScheduleTimes.endTime,
                            secondStartTime:
                              record.manualScheduleTimes.secondStartTime ?? "",
                            secondEndTime:
                              record.manualScheduleTimes.secondEndTime ?? "",
                          });
                        }
                        setEditingRecord(true);
                      }}
                    >
                      <Pencil />
                      Sửa
                    </Button>
                  )}
                </div>
                {!editingRecord ? (
                  <div className="mt-4 space-y-4">
                    <div className="grid gap-4 sm:grid-cols-4">
                      <div className="text-sm font-medium">
                        <span className="block">Ca làm</span>
                        <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink-muted">
                          {record.manualWorkScheduleName ??
                            record.workScheduleName ??
                            "Chưa có ca"}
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
                          {record.latePenalty == null
                            ? "0đ"
                            : formatMoney(record.latePenalty)}
                        </div>
                      </div>
                      <div className="text-sm font-medium">
                        <span className="block">Thưởng (đ)</span>
                        <div className="mt-1 flex h-12 items-center justify-end rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink-muted">
                          {record.manualReward == null
                            ? "0đ"
                            : formatMoney(record.manualReward)}
                        </div>
                      </div>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      {record.sessions?.map((session) => (
                        <div
                          key={session.id}
                          className="rounded-xl border border-border p-4"
                        >
                          <p className="text-lg font-semibold">
                            Ca {session.sequence}{session.attendanceBranchName ? ` · ${session.attendanceBranchName}` : " · Chưa định vị"}
                          </p>
                          <div className="mt-4 grid gap-3 sm:grid-cols-2">
                            <div className="text-sm text-ink-muted">
                              <span className="block">Giờ vào</span>
                              <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink">
                                {timeInputOf(session.checkInAt) || "--:--:--"}
                              </div>
                            </div>
                            <div className="text-sm text-ink-muted">
                              <span className="block">Giờ ra</span>
                              <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink">
                                {timeInputOf(session.checkOutAt) || "--:--:--"}
                              </div>
                            </div>
                          </div>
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
                          onChange={(event) =>
                            setScheduleId(event.target.value)
                          }
                        >
                          <option value="">
                            Giữ ca hiện tại
                            {record.workScheduleName
                              ? ` (${record.workScheduleName})`
                              : ""}
                          </option>
                          <option value="MANUAL">Thủ công</option>
                          {schedules?.map((schedule) => (
                            <option key={schedule.id} value={schedule.id}>
                              {schedule.name} · {schedule.startTime}–
                              {schedule.endTime}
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
                          className="mt-1 h-12 rounded-xl px-3 text-base text-right"
                          placeholder={formatMoney(record.latePenalty)}
                          value={latePenalty}
                          onValueChange={setLatePenalty}
                        />
                      </label>
                      <label className="text-sm font-medium">
                        Thưởng (đ)
                        <MoneyInput
                          className="mt-1 h-12 rounded-xl px-3 text-base text-right"
                          placeholder={formatMoney(record.manualReward)}
                          value={reward}
                          onValueChange={setReward}
                        />
                      </label>
                      {scheduleId === "MANUAL" ? (
                        <div className="grid gap-2 sm:col-span-4 sm:grid-cols-4">
                          {(
                            [
                              ["startTime", "Giờ bắt đầu ca 1"],
                              ["endTime", "Giờ kết thúc ca 1"],
                              ["secondStartTime", "Giờ bắt đầu ca 2"],
                              ["secondEndTime", "Giờ kết thúc ca 2"],
                            ] as const
                          ).map(([key, label]) => (
                            <label key={key} className="text-sm font-medium">
                              {label}
                              <Input
                                className="mt-1"
                                type="time"
                                required
                                value={manualScheduleTimes[key]}
                                onChange={(event) =>
                                  setManualScheduleTimes((current) => ({
                                    ...current,
                                    [key]: event.target.value,
                                  }))
                                }
                              />
                            </label>
                          ))}
                        </div>
                      ) : null}{" "}
                      {hasApprovedLateArrival ? (
                        <label className="flex items-center gap-2 sm:col-span-4 text-sm font-medium">
                          <input
                            type="checkbox"
                            checked={latePenaltyWaived}
                            onChange={(event) =>
                              setLatePenaltyWaived(event.target.checked)
                            }
                          />
                          Miễn đi muộn theo đơn đã duyệt
                        </label>
                      ) : null}{" "}
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      {record.sessions?.map((session) => (
                        <div
                          key={session.id}
                          className="rounded-xl border border-border p-4"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-1 items-center gap-3">
                              <p className="shrink-0 text-lg font-semibold">Ca {session.sequence}</p>
                              <Select
                                aria-label={`Chi nhánh ca ${session.sequence}`}
                                className="h-10 min-w-0 flex-1 rounded-xl px-3 text-base text-ink"
                                value={sessionEdits[session.id]?.checkInLocationId ?? session.checkInLocationId ?? session.checkOutLocationId ?? ""}
                                onChange={(event) => setSessionEdits((current) => ({
                                  ...current,
                                  [session.id]: {
                                    ...current[session.id],
                                    checkInLocationId: event.target.value,
                                    checkOutLocationId: event.target.value,
                                  },
                                }))}
                              >
                                <option value="">Chưa định vị</option>
                                {eligibleLocations?.map((location) => <option key={location.id} value={location.id}>{location.branchName}</option>)}
                              </Select>
                            </div>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="size-8 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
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
                          <div className="mt-4 grid gap-3 sm:grid-cols-2">
                          <label className="block text-sm text-ink-muted">
                            Giờ vào
                            <Input
                              className="mt-1 h-12 rounded-xl px-3 text-base text-ink"
                              type="text"
                              inputMode="numeric"
                              maxLength={8}
                              autoComplete="off"
                              aria-label={`Giờ vào ca ${session.sequence} (HH:mm:ss)`}
                              placeholder="--:--:--"
                              value={
                                sessionEdits[session.id]?.checkInAt ??
                                timeInputOf(session.checkInAt)
                              }
                              onChange={(event) =>
                                setSessionEdits((current) => ({
                                  ...current,
                                  [session.id]: {
                                    ...current[session.id],
                                    checkInAt: formatTimeInput(event.target.value),
                                  },
                                }))
                              }
                            />
                          </label>
                          <label className="block text-sm text-ink-muted">
                            Giờ ra
                            <Input
                              className="mt-1 h-12 rounded-xl px-3 text-base text-ink"
                              type="text"
                              inputMode="numeric"
                              maxLength={8}
                              autoComplete="off"
                              aria-label={`Giờ ra ca ${session.sequence} (HH:mm:ss)`}
                              placeholder="--:--:--"
                              value={
                                sessionEdits[session.id]?.checkOutAt ??
                                timeInputOf(session.checkOutAt)
                              }
                              onChange={(event) =>
                                setSessionEdits((current) => ({
                                  ...current,
                                  [session.id]: {
                                    ...current[session.id],
                                    checkOutAt: formatTimeInput(event.target.value),
                                  },
                                }))
                              }
                            />
                          </label>
                          </div>
                        </div>
                      ))}
                    </div>
                    {(record.sessions?.length ?? 0) < 2 && !newSession ? (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() =>
                          setNewSession({
                            checkInAt: "",
                            checkOutAt: "",
                            checkInLocationId: "",
                            checkOutLocationId: "",
                          })
                        }
                      >
                        Thêm ca
                      </Button>
                    ) : null}
                    {newSession ? (
                      <div className="grid gap-4 sm:grid-cols-2">
                      <div className="rounded-xl border border-dashed border-accent-purple p-4 sm:col-start-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-semibold">
                            Ca {(record.sessions?.length ?? 0) + 1}
                          </p>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => setNewSession(null)}
                          >
                            Hủy
                          </Button>
                        </div>
                        <div className="mt-4 grid gap-3 sm:grid-cols-2">
                          <label className="text-sm text-ink-muted sm:col-span-2">
                            Chi nhánh
                            <Select
                              className="mt-1 h-10 rounded-xl px-3 text-base text-ink"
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
                          </label>
                          <label className="text-sm text-ink-muted">
                            Giờ vào
                            <Input
                              className="mt-1 h-12 rounded-xl px-3 text-base text-ink"
                              type="text"
                              inputMode="numeric"
                              maxLength={8}
                              autoComplete="off"
                              aria-label="Giờ vào ca mới (HH:mm:ss)"
                              placeholder="--:--:--"
                              value={newSession.checkInAt}
                              onChange={(event) =>
                                setNewSession((current) =>
                                  current
                                    ? {
                                        ...current,
                                        checkInAt: formatTimeInput(event.target.value),
                                      }
                                    : current,
                                )
                              }
                            />
                          </label>
                          <label className="text-sm text-ink-muted">
                            Giờ ra
                            <Input
                              className="mt-1 h-12 rounded-xl px-3 text-base text-ink"
                              type="text"
                              inputMode="numeric"
                              maxLength={8}
                              autoComplete="off"
                              aria-label="Giờ ra ca mới (HH:mm:ss)"
                              placeholder="--:--:--"
                              value={newSession.checkOutAt}
                              onChange={(event) =>
                                setNewSession((current) =>
                                  current
                                    ? {
                                        ...current,
                                        checkOutAt: formatTimeInput(event.target.value),
                                      }
                                    : current,
                                )
                              }
                            />
                          </label>
                        </div>
                      </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </section>
              <AttendanceApprovalSummary
                record={record}
                onDetails={() => setApprovalDetailOpen(true)}
              />
              {dayCorrections?.length ? (
                <section className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-sm">
                  <h3 className="font-bold text-amber-950">Đơn bù công</h3>
                  {dayCorrections.map((correction) => (
                    <div
                      key={correction.id}
                      className="flex items-center justify-between gap-3 rounded-lg bg-white/80 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">
                          {correction.reason}
                        </p>
                        <p className="text-xs text-ink-muted">
                          {[
                            correction.proposedCheckIn
                              ? `Vào ${formatVnTime(correction.proposedCheckIn, { seconds: false })}`
                              : "",
                            correction.proposedCheckOut
                              ? `Ra ${formatVnTime(correction.proposedCheckOut, { seconds: false })}`
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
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
          description={`Xóa toàn bộ dữ liệu chấm của ca ${deleteSessionId?.sequence ?? ""}?`}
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
                  kind: "ATTENDANCE",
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
            {record?.employee.fullName ? `${record.employee.fullName} · ` : ""}
            {reviewMode ? "Phê duyệt chấm công ngày" : "Chấm công ngày"}{" "}
            {record ? dateOf(record.workDate) : ""}
          </DialogTitle>
          {record ? (
            <div className="mt-5 space-y-4">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl border border-border bg-canvas/50 p-4 text-sm sm:grid-cols-4">
                <div>
                  <dt className="font-bold text-ink-muted">Trạng thái</dt>
                  <dd className="mt-1">
                    <StatusBadge status={record.status} />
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
                  <dd className="mt-1 font-medium">
                    {duration(record.totalMinutes)}
                  </dd>
                </div>
              </dl>
              <section className="rounded-xl border border-border bg-canvas/40 p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-bold text-ink">
                    Chi tiết bản ghi chấm công
                  </h3>
                  {canManageAttendance ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        if (!editingRecord && record.manualScheduleTimes) {
                          setScheduleId("MANUAL");
                          setManualScheduleTimes({
                            startTime: record.manualScheduleTimes.startTime,
                            endTime: record.manualScheduleTimes.endTime,
                            secondStartTime:
                              record.manualScheduleTimes.secondStartTime ?? "",
                            secondEndTime:
                              record.manualScheduleTimes.secondEndTime ?? "",
                          });
                        }
                        setEditingRecord((value) => !value);
                      }}
                    >
                      <Pencil />
                      {editingRecord ? "Đóng" : "Sửa"}
                    </Button>
                  ) : null}
                </div>
                <div className="mt-4 space-y-4">
                  <div className="grid gap-4 sm:grid-cols-4">
                    <div className="text-sm font-medium">
                      <span className="block">Ca làm</span>
                      <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink-muted">
                        {record.manualWorkScheduleName ??
                          record.workScheduleName ??
                          "Chưa có ca"}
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
                        {record.latePenalty == null
                          ? "0đ"
                          : formatMoney(record.latePenalty)}
                      </div>
                    </div>
                    <div className="text-sm font-medium">
                      <span className="block">Thưởng (đ)</span>
                        <div className="mt-1 flex h-12 items-center justify-end rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink-muted">
                        {record.manualReward == null
                          ? "0đ"
                          : formatMoney(record.manualReward)}
                      </div>
                    </div>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {record.sessions?.map((session) => (
                      <div
                        key={session.id}
                        className="rounded-xl border border-border p-4"
                      >
                            <p className="text-lg font-semibold">
                              Ca {session.sequence} · {eligibleLocations?.find((location) => location.id === (sessionEdits[session.id]?.checkInLocationId ?? session.checkInLocationId ?? session.checkOutLocationId))?.branchName ?? "Chưa định vị"}
                            </p>
                        <div className="mt-4 grid gap-3 sm:grid-cols-2">
                          <div className="text-sm text-ink-muted">
                            <span className="block">Giờ vào</span>
                            <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink">
                              {timeInputOf(session.checkInAt) || "--:--:--"}
                            </div>
                          </div>
                          <div className="text-sm text-ink-muted">
                            <span className="block">Giờ ra</span>
                            <div className="mt-1 flex h-12 items-center rounded-xl border border-border bg-canvas/50 px-3 text-base text-ink">
                              {timeInputOf(session.checkOutAt) || "--:--:--"}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
              {canManageAttendance && editingRecord ? (
                <section className="rounded-xl border border-border bg-canvas/40 p-4">
                  <div className="hidden">
                    <h3 className="font-bold text-ink">
                      Chỉnh sửa bản ghi chấm công
                    </h3>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => setEditingRecord((value) => !value)}
                    >
                      <Pencil />
                      {editingRecord ? "Đóng" : "Sửa"}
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
                            onChange={(event) =>
                              setScheduleId(event.target.value)
                            }
                          >
                            <option value="">
                              Giữ ca hiện tại
                              {record.workScheduleName
                                ? ` (${record.workScheduleName})`
                                : ""}
                            </option>
                            {schedules?.map((schedule) => (
                              <option key={schedule.id} value={schedule.id}>
                                {schedule.name} · {schedule.startTime}–
                                {schedule.endTime}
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
                            className="mt-1 h-12 rounded-xl px-3 text-base text-right"
                            placeholder={formatMoney(record.latePenalty)}
                            value={latePenalty}
                            onValueChange={setLatePenalty}
                          />
                        </label>
                        <label className="text-sm font-medium">
                          Thưởng (đ)
                          <MoneyInput
                            className="mt-1 h-12 rounded-xl px-3 text-base text-right"
                            placeholder={formatMoney(record.manualReward)}
                            value={reward}
                            onValueChange={setReward}
                          />
                        </label>
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {record.sessions?.map((session) => (
                          <div
                            key={session.id}
                            className="rounded-xl border border-border p-4"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-semibold">
                                Ca {session.sequence}
                              </p>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="hidden text-red-600 hover:bg-red-50 hover:text-red-700"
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
                                <Trash2 />
                              </Button>
                            </div>
                            <div className="mt-4 grid gap-3 sm:grid-cols-2">
                            <label className="block text-sm text-ink-muted">
                              Giờ vào
                              <Input
                                className="mt-1 h-12 rounded-xl px-3 text-base text-ink"
                                type="text"
                                inputMode="numeric"
                                maxLength={8}
                                autoComplete="off"
                                aria-label={`Giờ vào ca ${session.sequence} (HH:mm:ss)`}
                                placeholder="--:--:--"
                                defaultValue={timeInputOf(session.checkInAt)}
                                onChange={(event) =>
                                  setSessionEdits((current) => ({
                                    ...current,
                                    [session.id]: {
                                      ...current[session.id],
                                      checkInAt: formatTimeInput(event.target.value),
                                    },
                                  }))
                                }
                              />
                            </label>
                            <label className="block text-sm text-ink-muted">
                              Giờ ra
                              <Input
                                className="mt-1 h-12 rounded-xl px-3 text-base text-ink"
                                type="text"
                                inputMode="numeric"
                                maxLength={8}
                                autoComplete="off"
                                aria-label={`Giờ ra ca ${session.sequence} (HH:mm:ss)`}
                                placeholder="--:--:--"
                                defaultValue={timeInputOf(session.checkOutAt)}
                                onChange={(event) =>
                                  setSessionEdits((current) => ({
                                    ...current,
                                    [session.id]: {
                                      ...current[session.id],
                                      checkOutAt: formatTimeInput(event.target.value),
                                    },
                                  }))
                                }
                              />
                            </label>
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          disabled={
                            updateAdjustment.isPending ||
                            updateSession.isPending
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
              {reviewMode &&
              canReviewAttendance &&
              record.approvalStatus === "PENDING" ? (
                <ApprovalItemsReviewer
                  record={record}
                  onDeleted={() => onOpenChange(false)}
                />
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
                        <p className="truncate font-medium text-ink">
                          {correction.reason}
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
          ) : null}
        </DialogContent>
      </Dialog>
      <ApprovalRequestDialog
        open={approvalDetailOpen}
        onOpenChange={setApprovalDetailOpen}
        value={
          record?.approvalItems?.length || record?.approvalRequestNote
            ? ({
                kind: "ATTENDANCE",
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

export default function AbsensiPage() {
  const searchParams = useSearchParams();
  return searchParams.get("mode") === "history" ? (
    <CompanyView />
  ) : (
    <PersonalView />
  );
}

const approvalReasonLabel: Record<string, string> = {
  WRONG_SCHEDULE: "Đổi/Bổ sung ca",
  GPS_UNAVAILABLE: "Lỗi GPS",
  GPS_PERMISSION_DENIED: "Chưa cấp quyền GPS",
  OUTSIDE_GEOFENCE: "Ngoài điểm chấm công",
  CAMERA_PERMISSION_DENIED: "Không cấp quyền camera",
  FACE_UNRECOGNIZED: "Lỗi nhận diện",
  MISSED_PUNCH: "Quên chấm công",
  LATE_ARRIVAL: "Xin đi muộn",
  OVERTIME: "Làm thêm giờ",
  OTHER: "Lý do khác",
};

function approvalItemDetail(
  item: NonNullable<AttendanceRecord["approvalItems"]>[number],
) {
  if (item.type === "WRONG_SCHEDULE")
    return item.workScheduleName
      ? `Chuyển sang ca: ${item.workScheduleName}`
      : "Chuyển sang ca đã chọn";
  if (item.type === "MISSED_PUNCH")
    return `In 1: ${dateTimeOf(item.proposedCheckIn)} · Out 1: ${dateTimeOf(item.proposedCheckOut)} · In 2: ${dateTimeOf(item.proposedCheckIn2)} · Out 2: ${dateTimeOf(item.proposedCheckOut2)}`;
  if (item.type === "LATE_ARRIVAL")
    return item.proposedCheckIn
      ? `Giờ đến dự kiến: ${inputTimeOf(item.proposedCheckIn)}`
      : "Xin miễn phạt đi muộn";
  if (item.type === "OVERTIME")
    return `Xin ${item.overtimeMinutes ?? 0} phút${item.decision === "APPROVED" ? ` · Duyệt ${item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? 0} phút` : ""}`;
  if (["GPS_UNAVAILABLE", "GPS_PERMISSION_DENIED", "OUTSIDE_GEOFENCE"].includes(item.type)) return "Cập nhật lại điểm chấm đã chọn";
  if (item.type === "FACE_UNRECOGNIZED")
    return "Gắn lại lượt chấm cho tài khoản đã chọn";
  return null;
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
            Loại xin duyệt:{" "}
            {approvalReasonLabel[item?.type ?? "OTHER"] ??
              item?.type ??
              "Cập nhật chấm công"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <StatusBadge
            status={
              item?.decision ??
              record.approvalDisplayStatus ??
              record.approvalStatus
            }
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={onDetails}
          >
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
    (state) => state.hasPermission("attendance:delete"),
  );
  const canUpdateAttendance = useAuthStore(
    (state) => state.hasPermission("attendance:update"),
  );
  const [reviewNote, setReviewNote] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const { data: schedules } = useManualAttendanceWorkSchedules();
  const { data: locations } = useEligibleLocations(record.employee.id);
  const { data: employees } = useEmployees({
    pageSize: 100,
    sortBy: "fullName",
    sortOrder: "asc",
  });
  type ReviewItem = NonNullable<AttendanceRecord["approvalItems"]>[number] & {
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
        type: record.exceptionType ?? "OTHER",
        decision: "PENDING",
      },
  );
  const [editingItem, setEditingItem] = useState<string | null>(null);
  const updateItem = (patch: Partial<ReviewItem>) =>
    setItem((current) => ({ ...current, ...patch }));
  const workDate = record.workDate.slice(0, 10);
  const toWorkDateIso = (value?: string) => {
    if (!value) return undefined;
    const date = value.includes("T")
      ? new Date(value)
      : new Date(`${workDate}T${value}:00+07:00`);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  };
  const reasonDetail = (item: ReviewItem) => {
    if (item.type === "WRONG_SCHEDULE")
      return `Đổi từ: ${record.workScheduleName ?? "ca hiện tại"} → ${item.workScheduleName ?? "ca đã chọn"}`;
    return approvalItemDetail(item);
  };
  const saveDecision = (
    decision: "APPROVED" | "REJECTED" | "NEEDS_MORE_INFO",
  ) => {
    if (decision === "NEEDS_MORE_INFO") {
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
      ...(item.type === "MISSED_PUNCH"
        ? {
            proposedCheckIn: toWorkDateIso(item.proposedCheckIn),
            proposedCheckOut: toWorkDateIso(item.proposedCheckOut),
            proposedCheckIn2: toWorkDateIso(item.proposedCheckIn2),
            proposedCheckOut2: toWorkDateIso(item.proposedCheckOut2),
            missingPunchPenalty:
              item.missingPunchPenalty ?? record.missingPunchPenalty ?? 0,
          }
        : {}),
      ...(item.type === "WRONG_SCHEDULE"
        ? {
            workScheduleId: item.workScheduleId,
            workScheduleBranchIds: item.workScheduleBranchIds,
          }
        : {}),
      ...(["GPS_UNAVAILABLE", "GPS_PERMISSION_DENIED", "OUTSIDE_GEOFENCE"].includes(item.type)
        ? { branchLocationId: item.branchLocationId }
        : {}),
      ...(item.type === "FACE_UNRECOGNIZED"
        ? { targetEmployeeId: item.targetEmployeeId }
        : {}),
      ...(item.type === "OVERTIME"
        ? {
            overtimeApprovedMinutes:
              item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? 0,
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
            <span className="font-bold">Giải trình của nhân viên:</span>{" "}
            {record.approvalRequestNote || ""}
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
      {
        <div
          key={item.type}
          className={
            item.decision === "REJECTED"
              ? "rounded-lg bg-red-50 p-2 line-through opacity-70"
              : "rounded-lg p-2"
          }
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-sm font-medium">
                {approvalReasonLabel[item.type] ?? item.type}
              </span>
              {reasonDetail(item) ? (
                <span className="text-sm font-semibold text-amber-900">
                  — {reasonDetail(item)}
                </span>
              ) : null}
            </div>
            <div className="flex shrink-0 gap-1">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`Sửa ${approvalReasonLabel[item.type] ?? item.type}`}
                onClick={() =>
                  setEditingItem((current) =>
                    current === item.type ? null : item.type,
                  )
                }
              >
                <Pencil />
              </Button>
            </div>
          </div>
          {item.type === "MISSED_PUNCH" ? (
            <label className="mt-2 block max-w-xs text-xs font-medium text-ink-muted">
              Phạt quên chấm (đ)
              <Input
                className="mt-1 text-right"
                type="text"
                inputMode="numeric"
                value={new Intl.NumberFormat("vi-VN").format(
                  item.missingPunchPenalty ?? record.missingPunchPenalty ?? 0,
                )}
                onChange={(event) => {
                  const amount = event.target.value.replace(/\D/g, "");
                  updateItem({
                    missingPunchPenalty: amount ? Number(amount) : 0,
                  });
                }}
              />
            </label>
          ) : null}
          {editingItem === item.type ? (
            <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50/60 p-2">
              {item.type === "MISSED_PUNCH" ? (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <label className="text-xs text-ink-muted">
                    In 1
                    <Input
                      type="time"
                      value={inputTimeOf(item.proposedCheckIn)}
                      onChange={(event) =>
                        updateItem({
                          proposedCheckIn: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label className="text-xs text-ink-muted">
                    Out 1
                    <Input
                      type="time"
                      value={inputTimeOf(item.proposedCheckOut)}
                      onChange={(event) =>
                        updateItem({
                          proposedCheckOut: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label className="text-xs text-ink-muted">
                    In 2
                    <Input
                      type="time"
                      value={inputTimeOf(item.proposedCheckIn2)}
                      onChange={(event) =>
                        updateItem({
                          proposedCheckIn2: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label className="text-xs text-ink-muted">
                    Out 2
                    <Input
                      type="time"
                      value={inputTimeOf(item.proposedCheckOut2)}
                      onChange={(event) =>
                        updateItem({
                          proposedCheckOut2: event.target.value,
                        })
                      }
                    />
                  </label>
                </div>
              ) : null}
              {item.type === "WRONG_SCHEDULE" ? (
                <Select
                  value={item.workScheduleId ?? ""}
                  onChange={(event) => {
                    const schedule = schedules?.find(
                      (entry) => entry.id === event.target.value,
                    );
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
              {["GPS_UNAVAILABLE", "GPS_PERMISSION_DENIED", "OUTSIDE_GEOFENCE"].includes(item.type) ? (
                <Select
                  value={item.branchLocationId ?? ""}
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
              {item.type === "FACE_UNRECOGNIZED" ? (
                <Select
                  value={item.targetEmployeeId ?? ""}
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
              {item.type === "OVERTIME" ? (
                <label className="block text-sm font-medium">
                  Phút làm thêm được duyệt (nhân viên xin {item.overtimeMinutes ?? 0})
                  <Input
                    className="mt-1"
                    type="number"
                    min="0"
                    max="1440"
                    step="1"
                    value={
                      item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? ""
                    }
                    onChange={(event) =>
                      updateItem({
                        overtimeApprovedMinutes: event.target.value === ""
                          ? undefined
                          : Number(event.target.value),
                      })
                    }
                  />
                </label>
              ) : null}
            </div>
          ) : null}
        </div>
      }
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
          onClick={() => saveDecision("REJECTED")}
        >
          {review.isPending ? "Đang lưu…" : "Từ chối"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={review.isPending || !reviewNote.trim()}
          onClick={() => saveDecision("NEEDS_MORE_INFO")}
        >
          Cần bổ sung
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={
            review.isPending ||
            (item.type === "OVERTIME" &&
              (!Number.isInteger(
                item.overtimeApprovedMinutes ?? item.overtimeMinutes,
              ) ||
                (item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? -1) < 0 ||
                (item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? 1441) > 1440))
          }
          onClick={() => saveDecision("APPROVED")}
        >
          Duyệt
        </Button>
      </div>
      <ConfirmDeleteDialog
        open={deleteOpen}
        title={record.manualWorkScheduleName ? "Xóa chấm công thủ công" : "Xóa phiếu xin duyệt"}
        description={record.manualWorkScheduleName
          ? "Xóa bản ghi chấm công thủ công đang chờ duyệt này?"
          : "Xóa phiếu xin duyệt này? Lịch sử chấm công được giữ nguyên."}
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

// ---- Privileged (HR/Admin) company-wide view ----
function CompanyView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedAttendanceId = searchParams.get("attendanceId") ?? "";
  const requestedReviewMode = searchParams.get("review") === "1";
  const canReviewAttendance = useAuthStore((state) =>
    state.hasPermission("attendance:review"),
  );
  const canManageAttendance = useAuthStore(
    (state) => state.hasPermission("attendance:update"),
  );
  const { data: requestedRecord } = useAttendanceDetail(requestedAttendanceId);
  const [filters, setFilters] = useState({
    employeeIds: [] as string[],
    from: "",
    to: "",
    status: "",
  });
  const hasActiveFilters =
    filters.employeeIds.length > 0 ||
    Boolean(filters.from || filters.to || filters.status);
  const [employeeSearch, setEmployeeSearch] = useState("");
  const [employeeFilterOpen, setEmployeeFilterOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  useEffect(() => {
    if (!employeeFilterOpen) return;
    const onOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest("[data-employee-filter-container]")) return;
      setEmployeeFilterOpen(false);
      setEmployeeSearch("");
    };
    document.addEventListener("pointerdown", onOutsidePointerDown);
    return () => document.removeEventListener("pointerdown", onOutsidePointerDown);
  }, [employeeFilterOpen]);
  const query = useMemo(
    () => ({
      ...(filters.employeeIds.length
        ? { employeeId: filters.employeeIds.join(",") }
        : {}),
      ...Object.fromEntries(
        Object.entries(filters).filter(
          ([key, value]) => key !== "employeeIds" && Boolean(value),
        ),
      ),
    }),
    [filters],
  );
  const { data: list, isLoading } = useAttendanceHistory(query);
  const { data: employees } = useEmployees({
    pageSize: 100,
    sortBy: "fullName",
    sortOrder: "asc",
  });
  const matchingEmployees = employees?.items.filter((employee) =>
    `${employee.fullName} ${employee.employeeNo}`
      .toLocaleLowerCase("vi-VN")
      .includes(employeeSearch.trim().toLocaleLowerCase("vi-VN")),
  );
  const [dialogRecord, setDialogRecord] = useState<AttendanceRecord | null>(
    null,
  );
  const [dialogReviewMode, setDialogReviewMode] = useState(false);
  useEffect(() => {
    if (!requestedRecord) return;
    setDialogRecord(requestedRecord);
    setDialogReviewMode(requestedReviewMode && canReviewAttendance);
  }, [requestedRecord, requestedReviewMode, canReviewAttendance]);
  const closeDialog = (open: boolean) => {
    if (open) return;
    setDialogRecord(null);
    if (requestedAttendanceId)
      router.replace("/dashboard/absensi?mode=history");
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <PageHeader title="Lịch sử chấm công" />
      <section className="flex min-h-0 flex-1 flex-col rounded-card border border-border bg-card p-3 shadow-card sm:p-4">
        <DataTable
          tableId="attendance-records"
          fillAvailableHeight
          toolbarContent={
            <>
            <div className="hidden w-auto min-w-0 grid-cols-1 gap-3 lg:flex lg:flex-wrap lg:items-end">
              <div data-employee-filter-container className="relative min-w-0 space-y-1 lg:min-w-56 lg:flex-1">
                <label htmlFor="attendance-employee-filter" className="sr-only">
                  Nhân viên
                </label>
                <Input
                  id="attendance-employee-filter"
                  aria-label="Nhân viên"
                  role="combobox"
                  aria-expanded={employeeFilterOpen}
                  aria-controls="attendance-employee-options"
                  autoComplete="off"
                  value={
                    employeeFilterOpen
                      ? employeeSearch
                      : filters.employeeIds.length
                        ? `${filters.employeeIds.length} lựa chọn`
                        : "0 lựa chọn"
                  }
                  placeholder="0 lựa chọn"
                  onFocus={() => {
                    setEmployeeSearch("");
                    setEmployeeFilterOpen(true);
                  }}
                  onChange={(event) => {
                    setEmployeeSearch(event.target.value);
                    setEmployeeFilterOpen(true);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setEmployeeFilterOpen(false);
                  }}
                />
                {employeeFilterOpen ? (
                  <div
                    id="attendance-employee-options"
                    role="listbox"
                    aria-multiselectable="true"
                    className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-lg"
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={filters.employeeIds.length === 0}
                      className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-muted"
                      onClick={() => {
                        setFilters({ ...filters, employeeIds: [] });
                        setEmployeeSearch("");
                        setEmployeeFilterOpen(false);
                      }}
                    >
                      Bỏ chọn tất cả
                    </button>
                    {matchingEmployees?.map((employee) => (
                      <button
                        key={employee.id}
                        type="button"
                        role="option"
                        aria-selected={filters.employeeIds.includes(
                          employee.id,
                        )}
                        className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-muted"
                        onClick={() => {
                          setFilters({
                            ...filters,
                            employeeIds: filters.employeeIds.includes(
                              employee.id,
                            )
                              ? filters.employeeIds.filter(
                                  (id) => id !== employee.id,
                                )
                              : [...filters.employeeIds, employee.id],
                          });
                          setEmployeeSearch("");
                        }}
                      >
                        <span className="mr-2 inline-flex size-4 items-center justify-center rounded border border-border text-xs">
                          {filters.employeeIds.includes(employee.id) ? "✓" : ""}
                        </span>
                        {employee.fullName} · {employee.employeeNo}
                      </button>
                    ))}
                    {matchingEmployees?.length === 0 ? (
                      <p className="px-3 py-2 text-sm text-ink-muted">
                        Không tìm thấy nhân viên
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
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
              {hasActiveFilters && (
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="h-11 w-11 justify-self-start"
                  aria-label={"B\u1ecf b\u1ed9 l\u1ecdc"}
                  title={"B\u1ecf b\u1ed9 l\u1ecdc"}
                  onClick={() => {
                    setFilters({
                      employeeIds: [],
                      from: "",
                      to: "",
                      status: "",
                    });
                    setEmployeeSearch("");
                    setEmployeeFilterOpen(false);
                  }}
                >
                  <X />
                </Button>
              )}
              <div className="shrink-0">
                <AttendanceExportDialog filters={query as AttendanceHistoryFilters} />
              </div>
            </div>
            <div className="relative ml-auto lg:hidden">
              <Button type="button" variant="secondary" className="min-h-11 bg-card" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}>
                <Filter className="size-4" /> Lọc
              </Button>
              {filtersOpen && <div className="absolute right-0 top-full z-50 mt-2 grid w-[min(22rem,calc(100vw-2rem))] grid-cols-1 gap-3 rounded-2xl border border-border bg-card p-3 shadow-xl">
                <div data-employee-filter-container className="relative space-y-1">
                  <label htmlFor="attendance-employee-filter-mobile" className="sr-only">Nhân viên</label>
                  <Input
                    id="attendance-employee-filter-mobile"
                    aria-label="Nhân viên"
                    role="combobox"
                    aria-expanded={employeeFilterOpen}
                    autoComplete="off"
                    value={employeeFilterOpen ? employeeSearch : filters.employeeIds.length ? `${filters.employeeIds.length} lựa chọn` : "0 lựa chọn"}
                    placeholder="0 lựa chọn"
                    onFocus={() => { setEmployeeSearch(""); setEmployeeFilterOpen(true); }}
                    onChange={(event) => { setEmployeeSearch(event.target.value); setEmployeeFilterOpen(true); }}
                    onKeyDown={(event) => { if (event.key === "Escape") setEmployeeFilterOpen(false); }}
                  />
                  {employeeFilterOpen && <div role="listbox" aria-multiselectable="true" className="absolute left-0 right-0 top-full z-[60] mt-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-lg">
                    <button type="button" role="option" aria-selected={filters.employeeIds.length === 0} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas" onClick={() => { setFilters({ ...filters, employeeIds: [] }); setEmployeeSearch(""); setEmployeeFilterOpen(false); }}>Bỏ chọn tất cả</button>
                    {matchingEmployees?.map((employee) => <button key={employee.id} type="button" role="option" aria-selected={filters.employeeIds.includes(employee.id)} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas" onClick={() => { setFilters({ ...filters, employeeIds: filters.employeeIds.includes(employee.id) ? filters.employeeIds.filter((id) => id !== employee.id) : [...filters.employeeIds, employee.id] }); setEmployeeSearch(""); }}><span className="mr-2 inline-flex size-4 items-center justify-center rounded border border-border text-xs">{filters.employeeIds.includes(employee.id) ? "✓" : ""}</span>{employee.fullName} · {employee.employeeNo}</button>)}
                    {matchingEmployees?.length === 0 && <p className="px-3 py-2 text-sm text-ink-muted">Không tìm thấy nhân viên</p>}
                  </div>}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Input type="date" aria-label="Từ ngày" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} />
                  <Input type="date" aria-label="Đến ngày" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} />
                </div>
                <Select aria-label="Trạng thái" value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}>
                  <option value="">Tất cả trạng thái</option><option value="PRESENT">Có mặt</option><option value="LATE">Đi muộn</option><option value="NOT_ARRIVED">Chưa đến</option><option value="ABSENT">Vắng mặt</option><option value="LEAVE">Nghỉ phép</option><option value="PERMIT">Nghỉ có phép</option>
                </Select>
                {hasActiveFilters && <Button type="button" variant="secondary" className="justify-self-start" onClick={() => { setFilters({ employeeIds: [], from: "", to: "", status: "" }); setEmployeeSearch(""); setEmployeeFilterOpen(false); }}>Bỏ bộ lọc</Button>}
              </div>}
            </div>
            <div className="lg:hidden">
              <AttendanceExportDialog filters={query as AttendanceHistoryFilters} />
            </div>
            </>
          }
          columns={COMPANY_HISTORY_COLUMNS}
          data={list ?? []}
          loading={isLoading}
          searchable={false}
          rowGroup={{
            getKey: (record) => record.workDate.slice(0, 10),
            renderLabel: (date, records) => (
              <span className="inline-flex items-center gap-2">
                <span>{dateOf(date)}</span>
                <span className="font-normal text-ink-muted">
                  {new Set(records.map((record) => record.employee.id)).size}{" "}
                  nhân viên
                </span>
              </span>
            ),
          }}
          emptyTitle="Chưa có bản ghi chấm công"
          onRowClick={(record) => {
            if (record.isScheduledPlaceholder) return;
            setDialogReviewMode(false);
            setDialogRecord(record);
          }}
        />
      </section>
      <AttendanceDayDialog
        record={dialogRecord}
        onOpenChange={closeDialog}
        reviewMode={dialogReviewMode}
        manageMode={!dialogReviewMode && canManageAttendance}
        canManageAttendance={canManageAttendance}
      />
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
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [faceEnrollOpen, setFaceEnrollOpen] = useState(false);
  const canCreateAttendance = useAuthStore((state) =>
    state.hasPermission("attendance:create"),
  );
  const todayKey = vnTodayIso();
  const { data: todayRecords } = useAttendanceList(
    todayKey,
    Boolean(employeeId),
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
          {canCreateAttendance && employeeId ? (
            <Button
              type="button"
              variant="secondary"
              className="min-h-11 w-full sm:w-auto"
              onClick={() => setCorrectionOpen(true)}
            >
              <FilePenLine /> Bù công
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
      <PunchCameraDialog open={punchOpen} onOpenChange={setPunchOpen} />
      <CreateCorrectionDialog
        open={correctionOpen}
        onOpenChange={setCorrectionOpen}
      />

      {me && !me.enrolled && (
        <div className="flex flex-col gap-3 rounded-card border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <span className="font-medium">Chưa đăng ký khuôn mặt</span>
          <Button className="w-full shrink-0 sm:w-auto" onClick={() => setFaceEnrollOpen(true)}>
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
            <DialogTitle className="sr-only">Đăng ký khuôn mặt chấm công</DialogTitle>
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
            <AttendanceExportDialog filters={historyQuery as AttendanceHistoryFilters} />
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
