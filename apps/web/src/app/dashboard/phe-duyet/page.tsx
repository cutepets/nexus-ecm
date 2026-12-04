"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  CheckCircle2,
  ClipboardCheck,
  FilePenLine,
  Plus,
  XCircle,
} from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuthStore } from "@/stores/auth-store";
import {
  useAttendanceHistory,
  usePendingAttendanceApprovals,
  usePendingAttendanceCorrections,
  type AttendanceCorrectionRequest,
  type AttendanceRecord,
} from "@/features/attendance/api";
import { useLeaveRequests, type LeaveRequest } from "@/features/leave/api";
import { formatVnDate, formatVnTime, vnTodayIso } from "@/lib/vn-time";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import {
  ApprovalRequestDialog,
  LeaveRequestDialog,
  type ApprovalRequest,
} from "@/features/approvals/approval-request-dialog";
import {
  CorrectionRequestDialog,
  CreateCorrectionDialog,
} from "@/features/approvals/correction-request-dialog";

type SelectedRequest =
  | ApprovalRequest
  | { kind: "CORRECTION"; request: AttendanceCorrectionRequest };

type ApprovalItem = {
  id: string;
  kind: "ATTENDANCE" | "LEAVE" | "CORRECTION";
  employee: string;
  subtitle: string;
  status:
    | "PENDING"
    | "APPROVED"
    | "REJECTED"
    | "WITHDRAWN"
    | "DELETED"
    | "NEEDS_MORE_INFO";
  createdAt: string;
  request: SelectedRequest;
};

const attendanceReasonLabel: Record<string, string> = {
  WRONG_SCHEDULE: "Đổi/Bổ sung ca",
  GPS_UNAVAILABLE: "Lỗi GPS hoặc vị trí",
  GPS_PERMISSION_DENIED: "Chưa cấp quyền GPS",
  OUTSIDE_GEOFENCE: "Ngoài điểm chấm công",
  CAMERA_PERMISSION_DENIED: "Không cấp quyền camera",
  FACE_UNRECOGNIZED: "Lỗi nhận diện khuôn mặt",
  MISSED_PUNCH: "Quên chấm công",
  LATE_ARRIVAL: "Xin đi muộn (miễn phạt)",
  OVERTIME: "Làm thêm giờ",
  OTHER: "Lý do khác",
};

function attendanceItem(record: AttendanceRecord): ApprovalItem | null {
  if (!record.exceptionType && !record.approvalDisplayStatus) return null;
  const reasons = (
    record.approvalItems?.length
      ? record.approvalItems.map((item) => {
          const label = attendanceReasonLabel[item.type] ?? item.type;
          if (item.type === "WRONG_SCHEDULE" && item.workScheduleName)
            return `${label}: ${item.workScheduleName}`;
          if (item.type === "OVERTIME")
            return `${label}: ${item.overtimeMinutes ?? 0} phút`;
          return label;
        })
      : (
          record.approvalReasons ??
          (record.exceptionType ? [record.exceptionType] : [])
        ).map((reason) => attendanceReasonLabel[reason] ?? reason)
  ).join(", ");
  return {
    id: `attendance-${record.id}`,
    kind: "ATTENDANCE",
    employee: record.employee.fullName,
    subtitle: `${formatVnDate(record.workDate)} · ${reasons || "Sửa công"}`,
    status: record.approvalDisplayStatus ?? record.approvalStatus,
    createdAt: record.workDate,
    request: { kind: "ATTENDANCE", request: record },
  };
}

function leaveItem(request: LeaveRequest): ApprovalItem {
  return {
    id: `leave-${request.id}`,
    kind: "LEAVE",
    employee: request.employee.fullName,
    subtitle: `${request.leaveType.name} · ${formatVnDate(request.startDate)} – ${formatVnDate(request.endDate)}`,
    status: request.status,
    createdAt: request.createdAt,
    request: { kind: "LEAVE", request },
  };
}

function correctionItem(request: AttendanceCorrectionRequest): ApprovalItem {
  const times = [
    request.proposedCheckIn
      ? `Vào ${formatVnTime(request.proposedCheckIn, { seconds: false })}`
      : "",
    request.proposedCheckOut
      ? `Ra ${formatVnTime(request.proposedCheckOut, { seconds: false })}`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    id: `correction-${request.id}`,
    kind: "CORRECTION",
    employee: request.employee?.fullName ?? "Nhân viên",
    subtitle: `${formatVnDate(request.workDate)}${times ? ` · ${times}` : ""} · ${request.reason}`,
    status: request.status,
    createdAt: request.createdAt,
    request: { kind: "CORRECTION", request },
  };
}

function ApprovalList({
  items,
  empty,
  onSelect,
}: {
  items: ApprovalItem[];
  empty: string;
  onSelect: (item: ApprovalItem) => void;
}) {
  if (!items.length)
    return (
      <EmptyState
        icon={ClipboardCheck}
        title={empty}
        className="border border-border bg-card"
      />
    );
  return (
    <div className="space-y-2">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onSelect(item)}
          className="flex w-full items-center justify-between gap-4 rounded-card border border-border bg-card p-4 text-left shadow-card transition-colors hover:bg-canvas"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">{item.employee}</span>
              <span className="rounded-full bg-canvas px-2 py-0.5 text-xs text-ink-muted">
                {item.kind === "LEAVE"
                  ? "Nghỉ phép"
                  : item.kind === "CORRECTION"
                    ? "Bù công"
                    : "Xin duyệt chấm công"}
              </span>
            </div>
            <p className="mt-1 truncate text-sm text-ink-muted">
              {item.subtitle}
            </p>
          </div>
          <StatusBadge status={item.status} />
        </button>
      ))}
    </div>
  );
}

export default function ApprovalCenterPage() {
  const [selected, setSelected] = useState<ApprovalItem | null>(null);
  const [createCorrectionOpen, setCreateCorrectionOpen] = useState(false);
  const searchParams = useSearchParams();
  const requestedAttendanceId = searchParams.get("attendanceId");
  const requestedLeaveId = searchParams.get("leaveId");
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const employeeId = useAuthStore((state) => state.user?.employeeId);
  const canApproveLeave = hasPermission("leave:approve");
  const canCreateLeave = hasPermission("leave:create");
  const canReadLeave = hasPermission("leave:read");
  const canCreateAttendance = hasPermission("attendance:create");
  const canReadAttendance = hasPermission("attendance:read");
  const canReviewAttendance = hasPermission("attendance:review");
  const { data: leaves, isLoading: leavesLoading } = useLeaveRequests(
    {},
    canReadLeave,
  );
  const historyRange = useMemo(() => {
    const today = vnTodayIso();
    const anchor = new Date(`${today}T12:00:00+07:00`);
    const fromDate = new Date(anchor);
    fromDate.setUTCDate(fromDate.getUTCDate() - 90);
    const toDate = new Date(anchor);
    toDate.setUTCDate(toDate.getUTCDate() + 31);
    return { from: vnTodayIso(fromDate), to: vnTodayIso(toDate) };
  }, []);
  const { data: attendance, isLoading: attendanceLoading } =
    useAttendanceHistory(historyRange, canReadAttendance);
  const { data: pendingAttendance, isLoading: pendingLoading } =
    usePendingAttendanceApprovals(canReviewAttendance);
  const { data: pendingCorrections, isLoading: correctionsLoading } =
    usePendingAttendanceCorrections(canReviewAttendance);
  const mergedAttendance = useMemo(() => {
    const byId = new Map<string, AttendanceRecord>();
    for (const record of attendance ?? []) byId.set(record.id, record);
    for (const record of pendingAttendance ?? []) byId.set(record.id, record);
    return Array.from(byId.values());
  }, [attendance, pendingAttendance]);
  const items = useMemo(
    () =>
      [
        ...(canReadLeave
          ? (leaves ?? [])
              .filter(
                (request) =>
                  canApproveLeave || request.employee.id === employeeId,
              )
              .map(leaveItem)
          : []),
        ...(canReadAttendance || canReviewAttendance
          ? mergedAttendance
              .filter(
                (record) =>
                  canReviewAttendance || record.employee.id === employeeId,
              )
              .map(attendanceItem)
              .filter((item): item is ApprovalItem => Boolean(item))
          : []),
        ...(canReviewAttendance
          ? (pendingCorrections ?? []).map(correctionItem)
          : []),
      ].sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      ),
    [
      mergedAttendance,
      pendingCorrections,
      canApproveLeave,
      canReadAttendance,
      canReadLeave,
      canReviewAttendance,
      employeeId,
      leaves,
    ],
  );
  const pending = items.filter((item) => item.status === "PENDING");
  const supplement = items.filter((item) => item.status === "NEEDS_MORE_INFO");
  const rejected = items.filter((item) => item.status === "REJECTED");
  const approved = items.filter((item) => item.status === "APPROVED");

  useEffect(() => {
    if (!requestedAttendanceId && !requestedLeaveId) return;
    const matching = items.find((item) =>
      requestedAttendanceId
        ? item.request.kind === "ATTENDANCE" && item.request.request.id === requestedAttendanceId
        : item.request.kind === "LEAVE" && item.request.request.id === requestedLeaveId,
    );
    if (matching) setSelected(matching);
  }, [items, requestedAttendanceId, requestedLeaveId]);

  if (!canReadLeave && !canReadAttendance && !canCreateLeave)
    return (
      <EmptyState
        icon={ClipboardCheck}
        title="Bạn chưa được cấp quyền xem phiếu"
      />
    );
  const canApprove = canApproveLeave || canReviewAttendance;
  const selectItem = (item: ApprovalItem) => setSelected(item);
  const list = (values: ApprovalItem[], empty: string) => (
    <ApprovalList items={values} empty={empty} onSelect={selectItem} />
  );
  return (
    <>
      <div className="space-y-6">
        <PageHeader
          title="Phiếu duyệt"
          action={
            canCreateAttendance || canCreateLeave ? (
              <div className="flex flex-wrap gap-2">
                {canCreateAttendance && employeeId ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11"
                    onClick={() => setCreateCorrectionOpen(true)}
                  >
                    <FilePenLine /> Bù công
                  </Button>
                ) : null}
                {canCreateLeave ? (
                  <Button asChild className="min-h-11">
                    <Link href="/dashboard/cuti/baru">
                      <Plus /> Tạo phiếu
                    </Link>
                  </Button>
                ) : null}
              </div>
            ) : undefined
          }
        />
        <Tabs defaultValue="pending">
          <TabsList className="flex max-w-full overflow-x-auto">
            <TabsTrigger value="all">Tất cả ({items.length})</TabsTrigger>
            <TabsTrigger value="pending">
              Chờ duyệt ({pending.length})
            </TabsTrigger>
            <TabsTrigger value="supplement">
              Bổ sung ({supplement.length})
            </TabsTrigger>
            <TabsTrigger value="rejected">
              Từ chối ({rejected.length})
            </TabsTrigger>
            <TabsTrigger value="approved">
              Đã duyệt ({approved.length})
            </TabsTrigger>
          </TabsList>
          <p className="mt-3 text-sm text-ink-muted">
            {leavesLoading || attendanceLoading || pendingLoading || correctionsLoading
              ? "Đang tải danh sách phê duyệt…"
              : ""}
          </p>
          <TabsContent value="all">
            {list(items, "Chưa có phiếu nào")}
          </TabsContent>
          <TabsContent value="pending">
            {list(pending, "Không có phiếu chờ duyệt")}
          </TabsContent>
          <TabsContent value="supplement">
            {list(supplement, "Không có phiếu cần bổ sung")}
          </TabsContent>
          <TabsContent value="rejected">
            {list(rejected, "Không có phiếu bị từ chối")}
          </TabsContent>
          <TabsContent value="approved">
            {list(approved, "Chưa có phiếu được duyệt")}
          </TabsContent>
        </Tabs>
      </div>
      {selected?.request.kind === "LEAVE" ? (
        <LeaveRequestDialog
          open
          onOpenChange={(open) => {
            if (!open) setSelected(null);
          }}
          request={selected.request.request}
        />
      ) : selected?.request.kind === "CORRECTION" ? (
        <CorrectionRequestDialog
          open
          onOpenChange={(open) => {
            if (!open) setSelected(null);
          }}
          request={selected.request.request}
        />
      ) : (
        <ApprovalRequestDialog
          open={Boolean(selected)}
          onOpenChange={(open) => {
            if (!open) setSelected(null);
          }}
          value={
            selected?.request && selected.request.kind === "ATTENDANCE"
              ? selected.request
              : null
          }
        />
      )}
      <CreateCorrectionDialog
        open={createCorrectionOpen}
        onOpenChange={setCreateCorrectionOpen}
      />
    </>
  );
}
