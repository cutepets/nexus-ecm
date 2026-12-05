"use client";

import { Clock3, ExternalLink, Paperclip, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  EvidencePhotoAddButton,
  EvidencePhotoGrid,
} from "@/components/shared/evidence-photo-grid";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { TimeInput } from "@/components/ui/time-input";
import {
  type AttendanceRecord,
  type ApprovalRequestPayload,
  useAttendanceBranchOptions,
  useAttendanceDetail,
  useAttendanceApprovalHistory,
  useCreateAttendanceApprovalRequest,
  useDeleteAttendanceApprovalRequest,
  useEligibleLocations,
  useManualAttendanceWorkSchedules,
  useReviewAttendanceApproval,
  useWithdrawAttendanceApprovalRequest,
} from "@/features/attendance/api";
import { useEmployees } from "@/features/employees/api";
import type { LeaveRequest } from "@/features/leave/api";
import {
  formatLeaveTypeName,
  useDecideLeave,
  useDeleteLeaveAsManager,
  useLeaveRequest,
  useUpdateLeave,
  useWithdrawLeave,
} from "@/features/leave/api";
import { useAuthStore } from "@/stores/auth-store";
import { resolveClientUrl } from "@/lib/api-client";
import { formatVnDate, formatVnDateTime, formatVnTime } from "@/lib/vn-time";

export type ApprovalRequest =
  | { kind: "ATTENDANCE"; request: AttendanceRecord }
  | { kind: "LEAVE"; request: LeaveRequest };

const ATTENDANCE_REASON: Record<string, string> = {
  WRONG_SCHEDULE: "Đổi / bổ sung ca",
  GPS_UNAVAILABLE: "Lỗi GPS",
  GPS_PERMISSION_DENIED: "Chưa cấp quyền GPS",
  OUTSIDE_GEOFENCE: "Ngoài điểm chấm công",
  CAMERA_PERMISSION_DENIED: "Không cấp quyền camera",
  FACE_UNRECOGNIZED: "Lỗi nhận diện",
  MANUAL_ATTENDANCE: "Chấm công thủ công",
  MISSED_PUNCH: "Quên chấm công",
  LATE_ARRIVAL: "Xin đi muộn",
  OVERTIME: "Làm thêm giờ",
  OTHER: "Lý do khác",
};

function requestedTime(value?: string | null) {
  if (!value) return "";
  const formatted = formatVnTime(value, { seconds: false });
  return formatted || value;
}

function isCompleteTime(value: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

function requestedDateTime(workDate: string, time: string) {
  return time ? new Date(`${workDate.slice(0, 10)}T${time}:00+07:00`).toISOString() : undefined;
}

function attendanceItemDetail(
  item: NonNullable<AttendanceRecord["approvalItems"]>[number],
) {
  if (item.type === "WRONG_SCHEDULE")
    return item.workScheduleName
      ? `Ca mới: ${item.workScheduleName}`
      : "Thay đổi ca làm";
  if (item.type === "OVERTIME")
    return `Xin ${item.overtimeMinutes ?? 0} phút${item.decision === "APPROVED" ? ` · Duyệt ${item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? 0} phút` : ""}`;
  if (item.type === "MISSED_PUNCH")
    return [
      item.proposedCheckIn && `Vào 1: ${requestedTime(item.proposedCheckIn)}`,
      item.proposedCheckOut && `Ra 1: ${requestedTime(item.proposedCheckOut)}`,
      item.proposedCheckIn2 && `Vào 2: ${requestedTime(item.proposedCheckIn2)}`,
      item.proposedCheckOut2 && `Ra 2: ${requestedTime(item.proposedCheckOut2)}`,
    ]
      .filter(Boolean)
      .join(" · ");
  if (item.type === "LATE_ARRIVAL")
    return item.proposedCheckIn
      ? `Giờ xin: ${requestedTime(item.proposedCheckIn)}`
      : "Xin miễn phạt đi muộn";
  return "";
}

const HISTORY_LABEL: Record<string, string> = {
  CREATE: "Gửi phiếu",
  UPDATE: "Cập nhật phiếu",
  CANCEL_APPROVAL: "Hủy duyệt",
  NEEDS_MORE_INFO: "Yêu cầu bổ sung",
  APPROVE: "Duyệt",
  REJECT: "Từ chối",
  DELETE: "Xóa phiếu",
  EXPORT: "Xuất",
};

const LEAVE_ACTION_LABEL: Record<string, string> = {
  CREATED: "Tạo đơn",
  UPDATED: "Sửa đơn / bổ sung thông tin",
  APPROVED: "Duyệt đơn",
  REJECTED: "Từ chối đơn",
  NEEDS_MORE_INFO: "Yêu cầu bổ sung",
  APPROVAL_CANCELLED: "Hủy duyệt",
  WITHDRAWN: "Rút đơn",
  DELETED: "Xóa đơn",
};

export function ApprovalRequestDialog({
  open,
  onOpenChange,
  value,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: ApprovalRequest | null;
}) {
  const attendance = value?.kind === "ATTENDANCE" ? value.request : null;
  const leave = value?.kind === "LEAVE" ? value.request : null;
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const employeeId = useAuthStore((state) => state.user?.employeeId);
  const permissionScopes = useAuthStore((state) => state.user?.permissionScopes);
  const isAdmin = useAuthStore((state) =>
    Boolean(
      state.user?.isSuperAdmin ||
        state.user?.roles.includes("admin") ||
        state.user?.roles.includes("ADMIN"),
    ),
  );
  const canReadAttendance = hasPermission("attendance:read");
  const canReviewAttendance = hasPermission("attendance:review");
  const attendanceReadScope = permissionScopes?.["attendance:read"];
  const canReadAttendanceDetail = Boolean(
    canReadAttendance &&
      (isAdmin ||
        canReviewAttendance ||
        hasPermission("attendance:update") ||
        attendanceReadScope === "ALL" ||
        attendanceReadScope === "BRANCH" ||
        (attendance && employeeId === attendance.employee.id)),
  );
  const leaveDetailQuery = useLeaveRequest(open && leave ? leave.id : "");
  const leaveData = leaveDetailQuery.data ?? leave;
  const attendanceDetailQuery = useAttendanceDetail(
    open && attendance && canReadAttendanceDetail ? attendance.id : "",
  );
  const attendanceDetail = attendanceDetailQuery.data ?? attendance;
  const status = attendance
    ? (attendance.approvalDisplayStatus ?? attendance.approvalStatus)
    : leaveData?.status;
  const isOwner = Boolean(attendance && employeeId === attendance.employee.id);
  const isEditableStatus = status === "PENDING" || status === "NEEDS_MORE_INFO";
  const canEditAttendance = Boolean(isOwner && isEditableStatus);
  const canEditLeave = Boolean(
    leaveData &&
    employeeId === leaveData.employee.id &&
    hasPermission("leave:create") &&
    ["PENDING", "NEEDS_MORE_INFO", "REJECTED"].includes(leaveData.status),
  );
  const canProcessAttendance = Boolean(
    attendance && canReviewAttendance && (isEditableStatus || status === "APPROVED"),
  );
  const canProcessLeave = Boolean(
    leaveData &&
    hasPermission("leave:approve") &&
    (isEditableStatus || leaveData.status === "APPROVED"),
  );
  const canDeleteLeave = Boolean(
    leaveData &&
    hasPermission("leave:approve") &&
    ["PENDING", "NEEDS_MORE_INFO"].includes(leaveData.status),
  );
  const canWithdrawAttendance = Boolean(
    attendance &&
      isOwner &&
      hasPermission("attendance:create") &&
      ["PENDING", "NEEDS_MORE_INFO"].includes(status ?? ""),
  );
  const canDeleteAttendance = Boolean(
    attendance &&
      (canWithdrawAttendance || isAdmin) &&
      ["PENDING", "NEEDS_MORE_INFO"].includes(status ?? ""),
  );
  const [editing, setEditing] = useState(false);
  const [confirmDeleteAttendanceOpen, setConfirmDeleteAttendanceOpen] = useState(false);
  const [attendanceDetailOpen, setAttendanceDetailOpen] = useState(false);
  const [note, setNote] = useState(attendance?.approvalRequestNote ?? "");
  const [requestType, setRequestType] = useState("");
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [checkIn2, setCheckIn2] = useState("");
  const [checkOut2, setCheckOut2] = useState("");
  const [overtimeMinutes, setOvertimeMinutes] = useState("");
  const [overtimeApprovedMinutes, setOvertimeApprovedMinutes] = useState("");
  const [workScheduleId, setWorkScheduleId] = useState("");
  const [workScheduleBranchIds, setWorkScheduleBranchIds] = useState<string[]>([]);
  const [branchLocationId, setBranchLocationId] = useState("");
  const [targetEmployeeId, setTargetEmployeeId] = useState("");
  const [evidencePhotos, setEvidencePhotos] = useState<string[]>([]);
  const [removedEvidencePhotoIndexes, setRemovedEvidencePhotoIndexes] = useState<number[]>([]);
  const [compressingPhotos, setCompressingPhotos] = useState(false);
  const [leaveReason, setLeaveReason] = useState(leaveData?.reason ?? "");
  const [leaveStartDate, setLeaveStartDate] = useState("");
  const [leaveEndDate, setLeaveEndDate] = useState("");
  const [leavePhotos, setLeavePhotos] = useState<string[]>([]);
  const [reviewNote, setReviewNote] = useState("");
  const historyQuery = useAttendanceApprovalHistory(
    attendance?.id,
    Boolean(open && attendance && canReadAttendance),
  );
  const updateRequest = useCreateAttendanceApprovalRequest();
  const reviewRequest = useReviewAttendanceApproval();
  const updateLeave = useUpdateLeave(leaveData?.id ?? "");
  const decideLeave = useDecideLeave(leaveData?.id ?? "");
  const deleteLeave = useDeleteLeaveAsManager();
  const deleteAttendance = useDeleteAttendanceApprovalRequest();
  const withdrawAttendance = useWithdrawAttendanceApprovalRequest();
  const withdrawLeave = useWithdrawLeave();
  const isRemovingAttendance =
    withdrawAttendance.isPending || deleteAttendance.isPending;
  const submittingRef = useRef(false);
  const firstItem = attendanceDetail?.approvalItems?.[0] ?? attendance?.approvalItems?.[0];
  const { data: schedules } = useManualAttendanceWorkSchedules(
    Boolean(open && editing && attendance),
  );
  const { data: branches } = useAttendanceBranchOptions(
    Boolean(open && editing && attendance && requestType === "WRONG_SCHEDULE"),
  );
  const { data: locations } = useEligibleLocations(
    open &&
      editing &&
      attendance &&
      ["GPS_UNAVAILABLE", "GPS_PERMISSION_DENIED", "OUTSIDE_GEOFENCE"].includes(
        requestType,
      )
      ? attendance.employee.id
      : "",
  );
  const { data: employees } = useEmployees(
    { pageSize: 100, sortBy: "fullName", sortOrder: "asc" },
    Boolean(open && editing && requestType === "FACE_UNRECOGNIZED"),
  );
  const selectedSchedule = schedules?.find((schedule) => schedule.id === workScheduleId);
  const scheduleSegmentCount = selectedSchedule?.secondStartTime && selectedSchedule.secondEndTime ? 2 : 1;
  const remainingEvidenceCount = (attendanceDetail?.approvalEvidencePhotos?.length ?? 0) - removedEvidencePhotoIndexes.length + evidencePhotos.length;
  const attendanceEditInvalid =
    note.trim().length < 5 ||
    remainingEvidenceCount > 5 ||
    (requestType === "MISSED_PUNCH" && !checkIn && !checkOut && !checkIn2 && !checkOut2) ||
    (requestType === "LATE_ARRIVAL" && !isCompleteTime(checkIn)) ||
    (requestType === "WRONG_SCHEDULE" && (!workScheduleId || workScheduleBranchIds.length !== scheduleSegmentCount || workScheduleBranchIds.some((id) => !id))) ||
    (["GPS_UNAVAILABLE", "GPS_PERMISSION_DENIED", "OUTSIDE_GEOFENCE"].includes(requestType) && !branchLocationId) ||
    (requestType === "FACE_UNRECOGNIZED" && !targetEmployeeId) ||
    (requestType === "OVERTIME" && (Number(overtimeMinutes) < 1 || Number(overtimeMinutes) > 1440));
  useEffect(() => {
    if (requestType !== "WRONG_SCHEDULE" || !selectedSchedule || !branches?.length) return;
    const count = selectedSchedule.secondStartTime && selectedSchedule.secondEndTime ? 2 : 1;
    setWorkScheduleBranchIds((current) =>
      Array.from({ length: count }, (_, index) => current[index] ?? branches[0]?.id ?? ""),
    );
  }, [branches, requestType, selectedSchedule]);
  useEffect(() => {
    setNote(attendance?.approvalRequestNote ?? "");
    const item = attendanceDetail?.approvalItems?.[0] ?? attendance?.approvalItems?.[0];
    setRequestType(item?.type ?? attendance?.exceptionType ?? "OTHER");
    setCheckIn(requestedTime(item?.proposedCheckIn));
    setCheckOut(requestedTime(item?.proposedCheckOut));
    setCheckIn2(requestedTime(item?.proposedCheckIn2));
    setCheckOut2(requestedTime(item?.proposedCheckOut2));
    setOvertimeMinutes(item?.overtimeMinutes ? String(item.overtimeMinutes) : "");
    setOvertimeApprovedMinutes(
      String(item?.overtimeApprovedMinutes ?? item?.overtimeMinutes ?? ""),
    );
    setWorkScheduleId(item?.workScheduleId ?? "");
    setWorkScheduleBranchIds(item?.workScheduleBranchIds ?? []);
    setBranchLocationId(item?.branchLocationId ?? "");
    setTargetEmployeeId(item?.targetEmployeeId ?? "");
    setEvidencePhotos([]);
    setRemovedEvidencePhotoIndexes([]);
    setCompressingPhotos(false);
    setLeaveReason(leaveData?.reason ?? "");
    setLeaveStartDate(leaveData ? new Date(leaveData.startDate).toISOString().slice(0, 10) : "");
    setLeaveEndDate(leaveData ? new Date(leaveData.endDate).toISOString().slice(0, 10) : "");
    setLeavePhotos([]);
    setReviewNote("");
    setEditing(false);
    setConfirmDeleteAttendanceOpen(false);
    setAttendanceDetailOpen(false);
    submittingRef.current = false;
  }, [
    open,
    attendance?.id,
    attendance?.approvalRequestNote,
    attendance?.workDate,
    attendance?.exceptionType,
    attendance?.approvalItems,
    attendanceDetail?.approvalItems,
    leaveData,
  ]);
  const saveEdit = () => {
    if (submittingRef.current || updateRequest.isPending) return;
    if (!attendance || note.trim().length < 5) return;
    const type = requestType as ApprovalRequestPayload["exceptionType"];
    if (type === "MISSED_PUNCH" && !checkIn && !checkOut && !checkIn2 && !checkOut2) return;
    if (type === "LATE_ARRIVAL" && !isCompleteTime(checkIn)) return;
    if (type === "WRONG_SCHEDULE" && (!workScheduleId || workScheduleBranchIds.some((id) => !id))) return;
    if (["GPS_UNAVAILABLE", "GPS_PERMISSION_DENIED", "OUTSIDE_GEOFENCE"].includes(type) && !branchLocationId) return;
    if (type === "FACE_UNRECOGNIZED" && !targetEmployeeId) return;
    if (type === "OVERTIME" && Number(overtimeMinutes) < 1) return;
    const workDate = attendance.workDate.slice(0, 10);
    submittingRef.current = true;
    updateRequest.mutate(
      {
        employeeId: attendance.employee.id,
        attendanceId: attendance.id,
        workDate,
        action: "REVIEW",
        exceptionType: type,
        note: note.trim(),
        proposedCheckIn:
          type === "MISSED_PUNCH" || type === "LATE_ARRIVAL"
            ? requestedDateTime(workDate, checkIn)
            : undefined,
        proposedCheckOut:
          type === "MISSED_PUNCH"
            ? requestedDateTime(workDate, checkOut)
            : undefined,
        proposedCheckIn2:
          type === "MISSED_PUNCH"
            ? requestedDateTime(workDate, checkIn2)
            : undefined,
        proposedCheckOut2:
          type === "MISSED_PUNCH"
            ? requestedDateTime(workDate, checkOut2)
            : undefined,
        overtimeMinutes: type === "OVERTIME" ? Number(overtimeMinutes) : undefined,
        workScheduleId: type === "WRONG_SCHEDULE" ? workScheduleId : undefined,
        workScheduleBranchIds: type === "WRONG_SCHEDULE" ? workScheduleBranchIds : undefined,
        branchLocationId: ["GPS_UNAVAILABLE", "GPS_PERMISSION_DENIED", "OUTSIDE_GEOFENCE"].includes(type) ? branchLocationId : undefined,
        targetEmployeeId: type === "FACE_UNRECOGNIZED" ? targetEmployeeId : undefined,
        evidencePhotos: evidencePhotos.length ? evidencePhotos : undefined,
        removeEvidencePhotoIndexes: removedEvidencePhotoIndexes.length ? removedEvidencePhotoIndexes : undefined,
      },
      {
        onSuccess: () => { setEditing(false); setEvidencePhotos([]); setRemovedEvidencePhotoIndexes([]); },
        onSettled: () => { submittingRef.current = false; },
      },
    );
  };
  const decide = (decision: "APPROVED" | "REJECTED" | "NEEDS_MORE_INFO" | "CANCEL_APPROVAL") => {
    if (!attendance || submittingRef.current || reviewRequest.isPending) return;
    submittingRef.current = true;
    reviewRequest.mutate(
      {
        id: attendance.id,
        ...(decision === "CANCEL_APPROVAL" ? { cancelApproval: true } : { decision }),
        note: reviewNote.trim() || undefined,
        ...(decision === "APPROVED" && firstItem?.type === "MISSED_PUNCH"
          ? {
            proposedCheckIn: firstItem.proposedCheckIn,
            proposedCheckOut: firstItem.proposedCheckOut,
            proposedCheckIn2: firstItem.proposedCheckIn2,
            proposedCheckOut2: firstItem.proposedCheckOut2,
            missingPunchPenalty:
              firstItem.missingPunchPenalty ?? attendance.missingPunchPenalty ?? 0,
          }
          : {}),
        ...(decision === "APPROVED" && firstItem?.type === "WRONG_SCHEDULE"
          ? {
            workScheduleId: firstItem.workScheduleId,
            workScheduleBranchIds: firstItem.workScheduleBranchIds,
          }
          : {}),
        ...(decision === "APPROVED" && ["GPS_UNAVAILABLE", "GPS_PERMISSION_DENIED", "OUTSIDE_GEOFENCE"].includes(firstItem?.type ?? "")
          ? { branchLocationId: firstItem?.branchLocationId }
          : {}),
        ...(decision === "APPROVED" && firstItem?.type === "FACE_UNRECOGNIZED"
          ? { targetEmployeeId: firstItem.targetEmployeeId }
          : {}),
        ...(decision === "APPROVED" && firstItem?.type === "OVERTIME"
          ? {
            overtimeApprovedMinutes: Number(
              overtimeApprovedMinutes || firstItem.overtimeMinutes || 0,
            ),
          }
          : {}),
      },
      {
        onSuccess: () => onOpenChange(false),
        onError: () => { submittingRef.current = false; },
      },
    );
  };
  const decideLeaveRequest = (
    decision: "APPROVED" | "REJECTED" | "NEEDS_MORE_INFO" | "CANCEL_APPROVAL",
  ) => {
    if (!leaveData || submittingRef.current || decideLeave.isPending) return;
    submittingRef.current = true;
    decideLeave.mutate(
      { decision, comment: reviewNote.trim() || undefined },
      {
        onSuccess: () => onOpenChange(false),
        onError: () => { submittingRef.current = false; },
      },
    );
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-5xl overflow-y-auto p-6">
        <div className="flex items-center justify-between gap-4">
          <DialogTitle>
            {leave ? "Chi tiết phiếu duyệt" : "Chi tiết phiếu duyệt"}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Xem thông tin, chỉnh sửa hoặc phê duyệt phiếu yêu cầu.
          </DialogDescription>
          <div className="flex items-center gap-2">
            {canDeleteAttendance ? (
              <Button
                type="button"
                variant="danger"
                size="sm"
                aria-label={canWithdrawAttendance ? "Rút đơn" : "Xóa"}
                title={canWithdrawAttendance ? "Rút đơn" : "Xóa"}
                disabled={isRemovingAttendance}
                onClick={() => setConfirmDeleteAttendanceOpen(true)}
              >
                <Trash2 className="size-4" />{" "}
                {canWithdrawAttendance ? "Rút đơn" : "Xóa"}
              </Button>
            ) : null}
            {canDeleteLeave ? <Button type="button" variant="danger" size="sm" disabled={deleteLeave.isPending} onClick={() => window.confirm("Xóa phiếu này? Lịch sử thao tác sẽ được giữ lại.") && deleteLeave.mutate(leaveData!.id, { onSuccess: () => onOpenChange(false) })}><Trash2 /></Button> : null}
            <Button type="button" variant="ghost" size="icon" aria-label="Đóng chi tiết phiếu duyệt" title="Đóng" onClick={() => onOpenChange(false)}><X /></Button>
          </div>
        </div>
        {attendance ? (
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(18rem,1fr)]">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas/50 p-4">
                <div>
                  <p className="font-semibold">{attendance.employee.fullName}</p>
                  <p className="text-sm text-ink-muted">
                    Chấm công ngày {formatVnDate(attendance.workDate)}
                  </p>
                </div>
                {status ? <StatusBadge status={status} /> : null}
              </div>
              <Button type="button" variant="secondary" onClick={() => setAttendanceDetailOpen(true)}>
                <Clock3 /> Xem chấm công
              </Button>
              <section className="space-y-3 rounded-xl border border-border p-4">
                <h3 className="font-semibold">
                  {attendance.approvalItems?.length
                    ? `Đơn xin ${ATTENDANCE_REASON[attendance.approvalItems[0].type]?.toLocaleLowerCase("vi-VN") ?? "chấm công"}`
                    : "Đơn xin chấm công"}
                </h3>
                <div className="text-sm">
                  <p className="text-xs text-ink-muted">Thời gian xin</p>
                  <p>{formatVnDate(attendance.workDate)}</p>
                  {attendance.approvalItems?.map((item, index) => attendanceItemDetail(item) ? (
                    <p key={`${item.type}-time-${index}`} className="mt-1 text-ink-muted">{attendanceItemDetail(item)}</p>
                  ) : null)}
                </div>
                <div>
                  <p className="text-sm font-medium">Nội dung</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-ink-muted">{attendance.approvalRequestNote || "—"}</p>
                </div>
                {!editing && (attendanceDetail?.approvalEvidencePhotos?.length ?? 0) > 0 ? (
                  <div>
                    <p className="mb-2 text-sm font-medium">
                      Ảnh minh chứng ({attendanceDetail?.approvalEvidencePhotos?.length})
                    </p>
                    {canReadAttendanceDetail && attendanceDetailQuery.isLoading ? (
                      <p className="text-xs text-ink-muted">Đang tải ảnh minh chứng…</p>
                    ) : (
                      <EvidencePhotoGrid
                        photos={attendanceDetail?.approvalEvidencePhotos ?? []}
                      />
                    )}
                  </div>
                ) : null}
              </section>
              <div className="space-y-2">
                {(attendance.approvalItems ?? []).map((item, index) => (
                  <div
                    key={`${item.type}-${index}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4"
                  >
                    <div>
                      {item.note ? (
                        <p className="mt-1 text-sm text-ink-muted">{item.note}</p>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
              {attendance.approvalReviewNote ? (
                <p className="text-sm text-ink-muted">
                  Phản hồi: {attendance.approvalReviewNote}
                </p>
              ) : null}
              {canEditAttendance ? (
                <section className="rounded-xl border border-border p-4">
                  {!editing ? (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setEditing(true)}
                    >
                      <Pencil /> Sửa phiếu
                    </Button>
                  ) : (
                    <div className="space-y-3">
                      <label className="block text-sm font-medium">
                        Loại xin duyệt
                        <Select
                          className="mt-1"
                          value={requestType}
                          onChange={(event) => setRequestType(event.target.value)}
                        >
                          <option value="MISSED_PUNCH">Quên chấm công</option>
                          <option value="WRONG_SCHEDULE">Đổi / bổ sung ca</option>
                          <option value="GPS_PERMISSION_DENIED">Chưa cấp quyền GPS</option>
                          <option value="CAMERA_PERMISSION_DENIED">Không cấp quyền camera</option>
                          <option value="GPS_UNAVAILABLE">Không lấy được vị trí</option>
                          <option value="OUTSIDE_GEOFENCE">Ngoài vùng chấm công</option>
                          <option value="FACE_UNRECOGNIZED">Lỗi nhận diện</option>
                          <option value="LATE_ARRIVAL">Xin đi muộn</option>
                          <option value="OVERTIME">Làm thêm giờ</option>
                          <option value="OTHER">Lý do khác</option>
                        </Select>
                      </label>
                      {requestType === "MISSED_PUNCH" ? (
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="text-sm">
                            <span className="block">Giờ vào 1</span>
                            <TimeInput className="mt-1" aria-label="Giờ vào 1" showSeconds={false} value={checkIn} onChange={setCheckIn} />
                          </div>
                          <div className="text-sm">
                            <span className="block">Giờ ra 1</span>
                            <TimeInput className="mt-1" aria-label="Giờ ra 1" showSeconds={false} value={checkOut} onChange={setCheckOut} />
                          </div>
                          <div className="text-sm">
                            <span className="block">Giờ vào 2</span>
                            <TimeInput className="mt-1" aria-label="Giờ vào 2" showSeconds={false} value={checkIn2} onChange={setCheckIn2} />
                          </div>
                          <div className="text-sm">
                            <span className="block">Giờ ra 2</span>
                            <TimeInput className="mt-1" aria-label="Giờ ra 2" showSeconds={false} value={checkOut2} onChange={setCheckOut2} />
                          </div>
                        </div>
                      ) : null}
                      {requestType === "LATE_ARRIVAL" ? (
                        <div className="text-sm">
                          <span className="block">Giờ dự kiến đến *</span>
                          <TimeInput className="mt-1" aria-label="Giờ dự kiến đến" showSeconds={false} required value={checkIn} onChange={setCheckIn} />
                        </div>
                      ) : null}
                      {requestType === "WRONG_SCHEDULE" ? (
                        <div className="space-y-3">
                          <label className="block text-sm">
                            Ca muốn đổi sang
                            <Select className="mt-1" value={workScheduleId} onChange={(event) => setWorkScheduleId(event.target.value)}>
                              <option value="">Chọn ca</option>
                              {(schedules ?? []).map((schedule) => <option key={schedule.id} value={schedule.id}>{schedule.name} · {schedule.startTime}–{schedule.endTime}{schedule.secondStartTime && schedule.secondEndTime ? ` · ${schedule.secondStartTime}–${schedule.secondEndTime}` : ""}</option>)}
                            </Select>
                          </label>
                          <div className={scheduleSegmentCount === 2 ? "grid gap-3 sm:grid-cols-2" : "space-y-3"}>
                            {Array.from({ length: scheduleSegmentCount }, (_, index) => (
                              <label className="block text-sm" key={index}>
                                {scheduleSegmentCount === 2 ? `Chi nhánh ca ${index + 1}` : "Chi nhánh"}
                                <Select className="mt-1" value={workScheduleBranchIds[index] ?? ""} onChange={(event) => setWorkScheduleBranchIds((current) => current.map((id, item) => item === index ? event.target.value : id))}>
                                  <option value="">Chọn chi nhánh</option>
                                  {(branches ?? []).map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                                </Select>
                              </label>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      {["GPS_UNAVAILABLE", "GPS_PERMISSION_DENIED", "OUTSIDE_GEOFENCE"].includes(requestType) ? (
                        <label className="block text-sm">
                          Chi nhánh
                          <Select className="mt-1" value={branchLocationId} onChange={(event) => setBranchLocationId(event.target.value)}>
                            <option value="">Chọn địa điểm</option>
                            {(locations ?? []).map((location) => <option key={location.id} value={location.id}>{location.branchName}</option>)}
                          </Select>
                        </label>
                      ) : null}
                      {requestType === "FACE_UNRECOGNIZED" ? (
                        <label className="block text-sm">
                          Nhân viên cần gắn lượt chấm
                          <Select className="mt-1" value={targetEmployeeId} onChange={(event) => setTargetEmployeeId(event.target.value)}>
                            <option value="">Chọn nhân viên</option>
                            {(employees?.items ?? []).map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName} · {employee.employeeNo}</option>)}
                          </Select>
                        </label>
                      ) : null}
                      {requestType === "OVERTIME" ? (
                        <label className="block text-sm">Số phút xin làm thêm<Input className="mt-1" type="number" min="1" max="1440" value={overtimeMinutes} onChange={(event) => setOvertimeMinutes(event.target.value)} /></label>
                      ) : null}
                      <label className="block text-sm font-medium">
                        Nội dung
                        <textarea
                          value={note}
                          onChange={(event) => setNote(event.target.value)}
                          className="mt-1 min-h-24 w-full rounded-xl border border-border px-3 py-2 text-sm"
                          maxLength={1000}
                        />
                      </label>
                      <div className="space-y-2">
                        <p className="text-sm font-medium">
                          Ảnh chứng minh ({remainingEvidenceCount}/5)
                        </p>
                        <EvidencePhotoAddButton
                          remainingSlots={Math.max(0, 5 - remainingEvidenceCount)}
                          onAddPhotos={(photos) =>
                            setEvidencePhotos((current) =>
                              [...current, ...photos].slice(0, 5),
                            )
                          }
                          onProcessingChange={setCompressingPhotos}
                        />
                      </div>
                      {((attendanceDetail?.approvalEvidencePhotos?.length ?? 0) > 0 || evidencePhotos.length > 0) ? (
                        <div>
                          <p className="mb-2 text-sm font-medium">Ảnh chứng minh ({remainingEvidenceCount}/5)</p>
                          <EvidencePhotoGrid
                            columnsClassName="grid-cols-3 gap-2"
                            photos={[
                              ...(attendanceDetail?.approvalEvidencePhotos ?? [])
                                .map((photo, index) => ({ photo, index }))
                                .filter(({ index }) => !removedEvidencePhotoIndexes.includes(index))
                                .map(({ photo, index }) => ({
                                  src: photo,
                                  key: `existing-att-${index}-${photo.slice(-16)}`,
                                  label: `Ảnh chứng minh ${index + 1}`,
                                  onRemove: () =>
                                    setRemovedEvidencePhotoIndexes((current) =>
                                      current.includes(index) ? current : [...current, index],
                                    ),
                                })),
                              ...evidencePhotos.map((photo, index) => ({
                                src: photo,
                                key: `new-att-${index}-${photo.slice(-16)}`,
                                label: `Ảnh mới ${index + 1}`,
                                isNew: true,
                                onRemove: () =>
                                  setEvidencePhotos((current) =>
                                    current.filter((_, itemIndex) => itemIndex !== index),
                                  ),
                              })),
                            ]}
                          />
                        </div>
                      ) : null}
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => setEditing(false)}
                        >
                          Hủy
                        </Button>
                        <Button
                          type="button"
                          disabled={
                            updateRequest.isPending || attendanceEditInvalid
                          }
                          onClick={saveEdit}
                        >
                          Lưu
                        </Button>
                      </div>
                    </div>
                  )}
                </section>
              ) : null}
              {canProcessAttendance ? (
                <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
                  {firstItem?.type === "OVERTIME" && status !== "APPROVED" ? (
                    <label className="mb-3 block text-sm font-medium text-amber-950">
                      Số phút làm thêm được duyệt
                      <Input
                        className="mt-1 bg-white"
                        type="number"
                        min="0"
                        max="1440"
                        step="1"
                        value={overtimeApprovedMinutes}
                        onChange={(event) =>
                          setOvertimeApprovedMinutes(event.target.value)
                        }
                      />
                    </label>
                  ) : null}
                  <label className="block text-sm font-medium text-amber-950">
                    {status === "APPROVED" ? "Ghi chú hủy duyệt (không bắt buộc)" : "Ghi chú hoặc nội dung cần nhân viên bổ sung"}
                    <textarea
                      value={reviewNote}
                      onChange={(event) => setReviewNote(event.target.value)}
                      className="mt-1 min-h-20 w-full rounded-xl border border-amber-200 bg-white px-3 py-2 text-sm font-normal"
                      maxLength={1000}
                    />
                  </label>
                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    {status === "APPROVED" ? (
                      <Button type="button" variant="secondary" disabled={reviewRequest.isPending} onClick={() => decide("CANCEL_APPROVAL")}>
                        <X /> Hủy duyệt
                      </Button>
                    ) : <>
                      <Button type="button" variant="danger" disabled={reviewRequest.isPending} onClick={() => decide("REJECTED")}>Từ chối</Button>
                      <Button type="button" variant="secondary" disabled={reviewRequest.isPending || !reviewNote.trim()} onClick={() => decide("NEEDS_MORE_INFO")}>Cần bổ sung</Button>
                      <Button
                        type="button"
                        disabled={
                          reviewRequest.isPending ||
                          (firstItem?.type === "OVERTIME" &&
                            ((overtimeApprovedMinutes === "" && !firstItem.overtimeMinutes) ||
                              !Number.isInteger(Number(overtimeApprovedMinutes)) ||
                              Number(overtimeApprovedMinutes) < 0 ||
                              Number(overtimeApprovedMinutes) > 1440))
                        }
                        onClick={() => decide("APPROVED")}
                      >Duyệt</Button>
                    </>}
                  </div>
                </section>
              ) : null}
            </div>
            <section className="rounded-xl border border-border p-4">
              <h3 className="mb-3 font-medium">Lịch sử thao tác</h3>
              {historyQuery.data?.length ? (
                <ol className="space-y-3">
                  {historyQuery.data.map((entry) => (
                    <li key={entry.id} className="border-l-2 border-border pl-3">
                      <p className="text-sm font-medium">{HISTORY_LABEL[entry.detailAction ?? entry.action] ?? entry.detailAction ?? entry.action}</p>
                      <p className="mt-0.5 text-xs text-ink-muted">{entry.actor?.fullName ?? "Hệ thống"} · {formatVnDateTime(entry.createdAt, "medium")}</p>
                    </li>
                  ))}
                </ol>
              ) : <p className="text-sm text-ink-muted">Chưa có thao tác.</p>}
            </section>
          </div>
        ) : leaveData ? (
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(18rem,1fr)]">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas/50 p-4">
                <div>
                  <p className="font-semibold">{leaveData.employee.fullName}</p>
                  <p className="text-sm text-ink-muted">
                    {formatLeaveTypeName(leaveData.leaveType.name)} · {leaveData.employee.employeeNo}
                  </p>
                </div>
                <StatusBadge status={leaveData.status} />
              </div>
              <section className="rounded-xl border border-border p-4">
                <h3 className="font-semibold">{formatLeaveTypeName(leaveData.leaveType.name)}</h3>
                {editing && canEditLeave ? (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-sm">Từ ngày<Input type="date" value={leaveStartDate} onChange={(event) => setLeaveStartDate(event.target.value)} /></label>
                    <label className="space-y-1 text-sm">Đến ngày<Input type="date" value={leaveEndDate} onChange={(event) => setLeaveEndDate(event.target.value)} /></label>
                  </div>
                ) : (
                  <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                    <div><p className="text-xs text-ink-muted">Thời gian xin · Bắt đầu</p><p>{formatVnDate(leaveData.startDate)}</p></div>
                    <div><p className="text-xs text-ink-muted">Kết thúc</p><p>{formatVnDate(leaveData.endDate)}</p></div>
                  </div>
                )}
                <label className="mt-3 block text-sm font-medium">Nội dung
                  {canEditLeave && editing ? (
                    <Textarea
                      value={leaveReason}
                      onChange={(event) => setLeaveReason(event.target.value)}
                      className="mt-1 min-h-24"
                    />
                  ) : (
                    <span className="mt-1 block whitespace-pre-wrap font-normal text-ink-muted">{leaveData.reason}</span>
                  )}
                </label>
                {editing && canEditLeave ? (
                  <div className="mt-3 space-y-2">
                    <p className="text-sm font-medium">
                      Ảnh minh chứng ({(leaveData.evidencePhotos?.length ?? 0) + leavePhotos.length}/5)
                    </p>
                    <EvidencePhotoAddButton
                      remainingSlots={Math.max(
                        0,
                        5 - (leaveData.evidencePhotos?.length ?? 0) - leavePhotos.length,
                      )}
                      onAddPhotos={(encoded) =>
                        setLeavePhotos((current) =>
                          [...current, ...encoded].slice(
                            0,
                            Math.max(0, 5 - (leaveData.evidencePhotos?.length ?? 0)),
                          ),
                        )
                      }
                      onProcessingChange={setCompressingPhotos}
                    />
                    {leavePhotos.length ? (
                      <EvidencePhotoGrid
                        photos={leavePhotos.map((photo, index) => ({
                          src: photo,
                          isNew: true,
                          label: `Ảnh mới ${index + 1}`,
                        }))}
                        columnsClassName="grid-cols-3 gap-2"
                        onRemove={(index) =>
                          setLeavePhotos((current) =>
                            current.filter((_, itemIndex) => itemIndex !== index),
                          )
                        }
                      />
                    ) : null}
                  </div>
                ) : null}
                {canEditLeave ? (
                  <div className="mt-3 flex justify-end gap-2">
                    {editing ? (
                      <>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => setEditing(false)}
                        >
                          Hủy
                        </Button>
                        <Button
                          type="button"
                          disabled={
                            compressingPhotos || updateLeave.isPending || leaveReason.trim().length < 3 || !leaveStartDate || !leaveEndDate
                          }
                          onClick={() => {
                            if (submittingRef.current || updateLeave.isPending) return;
                            submittingRef.current = true;
                            updateLeave.mutate(
                              { startDate: leaveStartDate, endDate: leaveEndDate, reason: leaveReason.trim(), ...(leavePhotos.length ? { evidencePhotos: [...(leaveData.evidencePhotos ?? []), ...leavePhotos] } : {}) },
                              {
                                onSuccess: () => { setEditing(false); setLeavePhotos([]); },
                                onSettled: () => { submittingRef.current = false; },
                              },
                            );
                          }}
                        >
                          Lưu
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setEditing(true)}
                      >
                        <Pencil /> Sửa phiếu
                      </Button>
                    )}
                  </div>
                ) : null}
              </section>
              {leaveData.evidencePhotos?.length ? (
                <section className="rounded-xl border border-border p-4">
                  <h3 className="mb-3 font-medium">
                    Ảnh chứng minh ({leaveData.evidencePhotos.length})
                  </h3>
                  {leaveDetailQuery.isLoading ? (
                    <p className="text-xs text-ink-muted">Đang tải ảnh minh chứng…</p>
                  ) : (
                    <EvidencePhotoGrid
                      photos={leaveData.evidencePhotos}
                      altPrefix="Ảnh chứng minh"
                    />
                  )}
                </section>
              ) : null}
              {leaveData.documentDownloadUrl ? (
                <section className="rounded-xl border border-border p-4">
                  <h3 className="mb-2 flex items-center gap-1.5 font-medium">
                    <Paperclip className="size-4" aria-hidden="true" />
                    Tệp minh chứng đính kèm
                  </h3>
                  {leaveDetailQuery.isLoading ? (
                    <p className="text-xs text-ink-muted">Đang tải tệp đính kèm…</p>
                  ) : /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(leaveData.documentUrl ?? "") ? (
                    <EvidencePhotoGrid
                      photos={[leaveData.documentDownloadUrl]}
                      altPrefix="Tệp minh chứng"
                    />
                  ) : (
                    <a
                      href={resolveClientUrl(leaveData.documentDownloadUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-canvas px-3 py-2 text-sm font-medium text-ink hover:bg-canvas/70"
                    >
                      <ExternalLink className="size-4" aria-hidden="true" />
                      Mở / Tải tệp đính kèm
                    </a>
                  )}
                </section>
              ) : null}
              {employeeId === leaveData.employee.id && ["PENDING", "NEEDS_MORE_INFO"].includes(leaveData.status) ? (
                <div className="flex justify-end"><Button type="button" variant="secondary" disabled={withdrawLeave.isPending} onClick={() => { if (submittingRef.current || withdrawLeave.isPending) return; if (!window.confirm("Bạn có muốn rút đơn này?")) return; submittingRef.current = true; withdrawLeave.mutate(leaveData.id, { onSuccess: () => onOpenChange(false), onError: () => { submittingRef.current = false; } }); }}>Rút đơn</Button></div>
              ) : null}
              {canProcessLeave ? (
                <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
                  <label className="block text-sm font-medium text-amber-950">
                    {leaveData.status === "APPROVED" ? "Ghi chú hủy duyệt (không bắt buộc)" : "Ghi chú hoặc nội dung cần nhân viên bổ sung"}
                    <Textarea
                      value={reviewNote}
                      onChange={(event) => setReviewNote(event.target.value)}
                      className="mt-1 min-h-20 border-amber-200 bg-white font-normal"
                      maxLength={1000}
                    />
                  </label>
                  <div className="mt-3 flex justify-end gap-2">
                    {leaveData.status === "APPROVED" ? (
                      <Button type="button" variant="secondary" disabled={decideLeave.isPending} onClick={() => decideLeaveRequest("CANCEL_APPROVAL")}><X /> Hủy duyệt</Button>
                    ) : <>
                      <Button
                        type="button"
                        variant="danger"
                        disabled={decideLeave.isPending}
                        onClick={() => decideLeaveRequest("REJECTED")}
                      >
                        Từ chối
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={decideLeave.isPending || !reviewNote.trim()}
                        onClick={() => decideLeaveRequest("NEEDS_MORE_INFO")}
                      >
                        Cần bổ sung
                      </Button>
                      <Button
                        type="button"
                        disabled={decideLeave.isPending}
                        onClick={() => decideLeaveRequest("APPROVED")}
                      >
                        Duyệt
                      </Button>
                    </>}
                  </div>
                </section>
              ) : null}
            </div>
            <section className="rounded-xl border border-border p-4">
              <h3 className="mb-3 font-medium">Lịch sử thao tác</h3>
              {leaveData.events?.length ? <ol className="space-y-3">{leaveData.events.map((event) => <li key={event.id} className="border-l-2 border-border pl-3"><p className="text-sm font-medium">{LEAVE_ACTION_LABEL[event.action] ?? event.action}</p><p className="mt-0.5 text-xs text-ink-muted">{event.actor?.fullName ?? "Hệ thống"} · {formatVnDateTime(event.createdAt, "medium")}</p>{event.comment ? <p className="mt-1 text-sm text-ink-muted">{event.comment}</p> : null}</li>)}</ol> : <p className="text-sm text-ink-muted">Chưa có thao tác.</p>}
            </section>
          </div>
        ) : null}
      </DialogContent>
      <Dialog open={confirmDeleteAttendanceOpen} onOpenChange={setConfirmDeleteAttendanceOpen}>
        <DialogContent className="max-w-md p-6">
          <DialogTitle>
            {canWithdrawAttendance ? "Rút đơn này?" : "Xóa phiếu này?"}
          </DialogTitle>
          <DialogDescription>
            {canWithdrawAttendance
              ? "Đơn xin duyệt sẽ được rút lại. Lịch sử thao tác vẫn được giữ lại."
              : "Phiếu sẽ bị xóa. Lịch sử thao tác vẫn được giữ lại."}
          </DialogDescription>
          <div className="mt-6 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={isRemovingAttendance}
              onClick={() => setConfirmDeleteAttendanceOpen(false)}
            >
              Hủy
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={isRemovingAttendance}
              onClick={() => {
                if (!attendance || submittingRef.current || isRemovingAttendance) return;
                submittingRef.current = true;
                const callbacks = {
                  onSuccess: () => {
                    setConfirmDeleteAttendanceOpen(false);
                    onOpenChange(false);
                  },
                  onSettled: () => {
                    submittingRef.current = false;
                  },
                };
                if (canWithdrawAttendance) {
                  withdrawAttendance.mutate(attendance.id, callbacks);
                } else {
                  deleteAttendance.mutate(attendance.id, callbacks);
                }
              }}
            >
              {isRemovingAttendance
                ? canWithdrawAttendance
                  ? "Đang rút…"
                  : "Đang xóa…"
                : canWithdrawAttendance
                  ? "Rút đơn"
                  : "Xóa"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={attendanceDetailOpen} onOpenChange={setAttendanceDetailOpen}>
        <DialogContent className="max-h-[85dvh] max-w-3xl overflow-y-auto p-6">
          <DialogTitle>Chi tiết chấm công</DialogTitle>
          <DialogDescription className="sr-only">
            Thông tin chi tiết các phiên chấm công trong ngày.
          </DialogDescription>
          {attendanceDetail ? (
            <div className="mt-4 space-y-4">
              <div className="rounded-xl border border-border bg-canvas/50 p-4">
                <p className="font-semibold">{attendanceDetail.employee.fullName}</p>
                <p className="text-sm text-ink-muted">{formatVnDate(attendanceDetail.workDate)}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {(attendanceDetail.sessions ?? []).map((session) => (
                  <section key={session.id} className="rounded-xl border border-border p-4">
                    <h3 className="font-medium">Ca {session.sequence}</h3>
                    <div className="mt-2 grid grid-cols-2 gap-3 text-sm">
                      <div><p className="text-ink-muted">Giờ vào</p><p>{formatVnTime(session.checkInAt)}</p></div>
                      <div><p className="text-ink-muted">Giờ ra</p><p>{session.checkOutAt ? formatVnTime(session.checkOutAt) : "--:--"}</p></div>
                    </div>
                  </section>
                ))}
              </div>
              <dl className="grid grid-cols-2 gap-3 rounded-xl border border-border p-4 text-sm sm:grid-cols-4">
                <div><dt className="text-ink-muted">Trạng thái</dt><dd><StatusBadge status={attendanceDetail.status} /></dd></div>
                <div><dt className="text-ink-muted">Tổng giờ</dt><dd>{(attendanceDetail.totalMinutes ?? 0) / 60} giờ</dd></div>
                <div><dt className="text-ink-muted">Chi nhánh</dt><dd>{attendanceDetail.attendanceBranchName || "—"}</dd></div>
                <div><dt className="text-ink-muted">Ca làm</dt><dd>{attendanceDetail.manualWorkScheduleName ?? attendanceDetail.workScheduleName ?? "Chưa có ca"}</dd></div>
              </dl>
            </div>
          ) : <p className="mt-4 text-sm text-ink-muted">Đang tải chi tiết chấm công…</p>}
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}

export function LeaveRequestDialog({
  open,
  onOpenChange,
  request,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: LeaveRequest | null;
}) {
  return (
    <ApprovalRequestDialog
      open={open}
      onOpenChange={onOpenChange}
      value={request ? { kind: "LEAVE", request } : null}
    />
  );
}
