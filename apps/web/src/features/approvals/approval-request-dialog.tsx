"use client";

import { Clock3, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  type AttendanceRecord,
  type ApprovalRequestPayload,
  useAttendanceDetail,
  useAttendanceApprovalHistory,
  useCreateAttendanceApprovalRequest,
  useReviewAttendanceApproval,
} from "@/features/attendance/api";
import type { LeaveRequest } from "@/features/leave/api";
import {
  useDecideLeave,
  useDeleteLeaveAsManager,
  useLeaveRequest,
  useUpdateLeave,
  useWithdrawLeave,
} from "@/features/leave/api";
import { useAuthStore } from "@/stores/auth-store";

export type ApprovalRequest =
  | { kind: "ATTENDANCE"; request: AttendanceRecord }
  | { kind: "LEAVE"; request: LeaveRequest };

const ATTENDANCE_REASON: Record<string, string> = {
  WRONG_SCHEDULE: "Đổi / bổ sung ca",
  GPS_UNAVAILABLE: "Lỗi GPS",
  FACE_UNRECOGNIZED: "Lỗi nhận diện",
  MISSED_PUNCH: "Quên chấm công",
  LATE_ARRIVAL: "Xin đi muộn",
  OVERTIME: "Làm thêm giờ",
  OTHER: "Lý do khác",
};

function requestedTime(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        hour: "2-digit",
        minute: "2-digit",
      }).format(date);
}

function attendanceItemDetail(
  item: NonNullable<AttendanceRecord["approvalItems"]>[number],
) {
  if (item.type === "WRONG_SCHEDULE")
    return item.workScheduleName
      ? `Ca mới: ${item.workScheduleName}`
      : "Thay đổi ca làm";
  if (item.type === "OVERTIME")
    return `Thời gian: ${item.overtimeMinutes ?? 0} phút`;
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
  UPDATE: "Cập nhật / hủy duyệt / yêu cầu bổ sung",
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

async function readEvidencePhoto(file: File): Promise<string> {
  const source = await new Promise<HTMLImageElement>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Không thể đọc ảnh"));
    reader.onload = () => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Ảnh không hợp lệ"));
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
  const scale = Math.min(1, 1280 / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(source.width * scale);
  canvas.height = Math.round(source.height * scale);
  canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.75);
}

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
  const leaveDetailQuery = useLeaveRequest(open && leave ? leave.id : "");
  const leaveData = leaveDetailQuery.data ?? leave;
  const attendanceDetailQuery = useAttendanceDetail(
    open && attendance ? attendance.id : "",
  );
  const attendanceDetail = attendanceDetailQuery.data ?? attendance;
  const status = attendance
    ? (attendance.approvalDisplayStatus ?? attendance.approvalStatus)
    : leaveData?.status;
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const employeeId = useAuthStore((state) => state.user?.employeeId);
  const canReviewAttendance = hasPermission("attendance:review");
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
  const [editing, setEditing] = useState(false);
  const [attendanceDetailOpen, setAttendanceDetailOpen] = useState(false);
  const [note, setNote] = useState(attendance?.approvalRequestNote ?? "");
  const [leaveReason, setLeaveReason] = useState(leaveData?.reason ?? "");
  const [leaveStartDate, setLeaveStartDate] = useState("");
  const [leaveEndDate, setLeaveEndDate] = useState("");
  const [leavePhotos, setLeavePhotos] = useState<string[]>([]);
  const [reviewNote, setReviewNote] = useState("");
  const historyQuery = useAttendanceApprovalHistory(
    attendance?.id,
    Boolean(open && attendance),
  );
  const updateRequest = useCreateAttendanceApprovalRequest();
  const reviewRequest = useReviewAttendanceApproval();
  const updateLeave = useUpdateLeave(leaveData?.id ?? "");
  const decideLeave = useDecideLeave(leaveData?.id ?? "");
  const deleteLeave = useDeleteLeaveAsManager();
  const withdrawLeave = useWithdrawLeave();
  const firstItem = attendance?.approvalItems?.[0];
  useEffect(() => {
    setNote(attendance?.approvalRequestNote ?? "");
    setLeaveReason(leaveData?.reason ?? "");
    setLeaveStartDate(leaveData ? new Date(leaveData.startDate).toISOString().slice(0, 10) : "");
    setLeaveEndDate(leaveData ? new Date(leaveData.endDate).toISOString().slice(0, 10) : "");
    setLeavePhotos([]);
    setReviewNote("");
    setEditing(false);
    setAttendanceDetailOpen(false);
  }, [
    attendance?.id,
    attendance?.approvalRequestNote,
    leaveData?.id,
    leaveData?.reason,
    leaveData?.startDate,
    leaveData?.endDate,
  ]);
  const saveEdit = () => {
    if (!attendance || !firstItem || note.trim().length < 5) return;
    updateRequest.mutate(
      {
        employeeId: attendance.employee.id,
        attendanceId: attendance.id,
        workDate: attendance.workDate,
        action: "REVIEW",
        exceptionType:
          firstItem.type as ApprovalRequestPayload["exceptionType"],
        note: note.trim(),
        proposedCheckIn: firstItem.proposedCheckIn,
        proposedCheckOut: firstItem.proposedCheckOut,
        proposedCheckIn2: firstItem.proposedCheckIn2,
        proposedCheckOut2: firstItem.proposedCheckOut2,
        overtimeMinutes: firstItem.overtimeMinutes,
        workScheduleId: firstItem.workScheduleId,
        branchLocationId: firstItem.branchLocationId,
        targetEmployeeId: firstItem.targetEmployeeId,
      },
      { onSuccess: () => setEditing(false) },
    );
  };
  const decide = (decision: "APPROVED" | "REJECTED" | "NEEDS_MORE_INFO" | "CANCEL_APPROVAL") => {
    if (!attendance) return;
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
        ...(decision === "APPROVED" && firstItem?.type === "GPS_UNAVAILABLE"
          ? { branchLocationId: firstItem.branchLocationId }
          : {}),
        ...(decision === "APPROVED" && firstItem?.type === "FACE_UNRECOGNIZED"
          ? { targetEmployeeId: firstItem.targetEmployeeId }
          : {}),
        ...(decision === "APPROVED" && firstItem?.type === "OVERTIME"
          ? { overtimeMinutes: firstItem.overtimeMinutes }
          : {}),
      },
      { onSuccess: () => onOpenChange(false) },
    );
  };
  const decideLeaveRequest = (
    decision: "APPROVED" | "REJECTED" | "NEEDS_MORE_INFO",
  ) => {
    if (!leaveData) return;
    decideLeave.mutate(
      { decision, comment: reviewNote.trim() || undefined },
      { onSuccess: () => onOpenChange(false) },
    );
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-5xl overflow-y-auto p-6">
        <div className="flex items-center justify-between gap-4">
        <DialogTitle>
          {leave ? "Chi tiết phiếu duyệt" : "Chi tiết phiếu duyệt"}
        </DialogTitle>
        {canDeleteLeave ? <Button type="button" variant="danger" size="sm" disabled={deleteLeave.isPending} onClick={() => window.confirm("Xóa phiếu này? Lịch sử thao tác sẽ được giữ lại.") && deleteLeave.mutate(leaveData!.id, { onSuccess: () => onOpenChange(false) })}><Trash2 /> Xóa phiếu</Button> : null}
        </div>
        {attendance ? (
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(18rem,1fr)]">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas/50 p-4">
              <div>
                <p className="font-semibold">{attendance.employee.fullName}</p>
                <p className="text-sm text-ink-muted">
                  Chấm công ngày{" "}
                  {new Date(attendance.workDate).toLocaleDateString("vi-VN")}
                </p>
              </div>
              {status ? <StatusBadge status={status} /> : null}
            </div>
            <Button type="button" variant="secondary" onClick={() => setAttendanceDetailOpen(true)}>
              <Clock3 /> Chi tiết chấm công
            </Button>
            <section className="space-y-3 rounded-xl border border-border p-4">
              <h3 className="font-semibold">
                {attendance.approvalItems?.length
                  ? `Đơn xin ${ATTENDANCE_REASON[attendance.approvalItems[0].type]?.toLocaleLowerCase("vi-VN") ?? "chấm công"}`
                  : "Đơn xin chấm công"}
              </h3>
              <div className="text-sm">
                <p className="text-xs text-ink-muted">Thời gian xin</p>
                <p>{new Date(attendance.workDate).toLocaleDateString("vi-VN")}</p>
                {attendance.approvalItems?.map((item, index) => attendanceItemDetail(item) ? (
                  <p key={`${item.type}-time-${index}`} className="mt-1 text-ink-muted">{attendanceItemDetail(item)}</p>
                ) : null)}
              </div>
              <div>
                <p className="text-sm font-medium">Nội dung</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-ink-muted">{attendance.approvalRequestNote || "—"}</p>
              </div>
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
                      Nội dung xin duyệt
                      <textarea
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                        className="mt-1 min-h-24 w-full rounded-xl border border-border px-3 py-2 text-sm"
                        maxLength={1000}
                      />
                    </label>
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
                          updateRequest.isPending || note.trim().length < 5
                        }
                        onClick={saveEdit}
                      >
                        Lưu thay đổi
                      </Button>
                    </div>
                  </div>
                )}
              </section>
            ) : null}
            {canProcessAttendance ? (
              <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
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
                    <Button type="button" disabled={reviewRequest.isPending} onClick={() => decide("APPROVED")}>Duyệt</Button>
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
                      <p className="text-sm font-medium">{HISTORY_LABEL[entry.action] ?? entry.action}</p>
                      <p className="mt-0.5 text-xs text-ink-muted">{entry.actor?.fullName ?? "Hệ thống"} · {new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(entry.createdAt))}</p>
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
                  {leaveData.leaveType.name} · {leaveData.employee.employeeNo}
                </p>
              </div>
              <StatusBadge status={leaveData.status} />
            </div>
            <section className="rounded-xl border border-border p-4">
              <h3 className="font-semibold">{leaveData.leaveType.name}</h3>
              {editing && canEditLeave ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-sm">Từ ngày<Input type="date" value={leaveStartDate} onChange={(event) => setLeaveStartDate(event.target.value)} /></label>
                  <label className="space-y-1 text-sm">Đến ngày<Input type="date" value={leaveEndDate} onChange={(event) => setLeaveEndDate(event.target.value)} /></label>
                </div>
              ) : (
                <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                  <div><p className="text-xs text-ink-muted">Thời gian xin · Bắt đầu</p><p>{new Date(leaveData.startDate).toLocaleDateString("vi-VN")}</p></div>
                  <div><p className="text-xs text-ink-muted">Kết thúc</p><p>{new Date(leaveData.endDate).toLocaleDateString("vi-VN")}</p></div>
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
                  <label className="block text-sm font-medium">Ảnh minh chứng<input type="file" accept="image/*" multiple disabled={(leaveData.evidencePhotos?.length ?? 0) + leavePhotos.length >= 5} onChange={async (event) => {
                    const input = event.currentTarget;
                    const files = Array.from(input.files ?? []).slice(0, Math.max(0, 5 - (leaveData.evidencePhotos?.length ?? 0) - leavePhotos.length));
                    const encoded = await Promise.all(files.map(readEvidencePhoto));
                    setLeavePhotos((current) => [...current, ...encoded].slice(0, 5 - (leaveData.evidencePhotos?.length ?? 0)));
                    input.value = "";
                  }} className="mt-1 block w-full rounded-lg border border-border p-2" /></label>
                  {leavePhotos.length ? <p className="text-xs text-ink-muted">Đã chọn thêm {leavePhotos.length} ảnh.</p> : null}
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
                          updateLeave.isPending || leaveReason.trim().length < 3 || !leaveStartDate || !leaveEndDate
                        }
                        onClick={() =>
                          updateLeave.mutate(
                            { startDate: leaveStartDate, endDate: leaveEndDate, reason: leaveReason.trim(), ...(leavePhotos.length ? { evidencePhotos: [...(leaveData.evidencePhotos ?? []), ...leavePhotos] } : {}) },
                            { onSuccess: () => { setEditing(false); setLeavePhotos([]); } },
                          )
                        }
                      >
                        Lưu thay đổi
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
                <h3 className="mb-3 font-medium">Ảnh chứng minh</h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {leaveData.evidencePhotos.map((photo, index) => <a key={`${photo.slice(-12)}-${index}`} href={photo} target="_blank" rel="noreferrer"><img src={photo} alt={`Ảnh chứng minh ${index + 1}`} className="aspect-square w-full rounded-lg object-cover" /></a>)}
                </div>
              </section>
            ) : null}
            {employeeId === leaveData.employee.id && ["PENDING", "NEEDS_MORE_INFO"].includes(leaveData.status) ? (
              <div className="flex justify-end"><Button type="button" variant="secondary" disabled={withdrawLeave.isPending} onClick={() => window.confirm("Bạn có muốn rút đơn này?") && withdrawLeave.mutate(leaveData.id, { onSuccess: () => onOpenChange(false) })}>Rút đơn</Button></div>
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
                    <Button type="button" variant="secondary" disabled={decideLeave.isPending} onClick={() => decideLeave.mutate({ decision: "CANCEL_APPROVAL", comment: reviewNote.trim() || undefined }, { onSuccess: () => onOpenChange(false) })}><X /> Hủy duyệt</Button>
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
              {leaveData.events?.length ? <ol className="space-y-3">{leaveData.events.map((event) => <li key={event.id} className="border-l-2 border-border pl-3"><p className="text-sm font-medium">{LEAVE_ACTION_LABEL[event.action] ?? event.action}</p><p className="mt-0.5 text-xs text-ink-muted">{event.actor?.fullName ?? "Hệ thống"} · {new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(event.createdAt))}</p>{event.comment ? <p className="mt-1 text-sm text-ink-muted">{event.comment}</p> : null}</li>)}</ol> : <p className="text-sm text-ink-muted">Chưa có thao tác.</p>}
            </section>
          </div>
        ) : null}
      </DialogContent>
      <Dialog open={attendanceDetailOpen} onOpenChange={setAttendanceDetailOpen}>
        <DialogContent className="max-h-[85dvh] max-w-3xl overflow-y-auto p-6">
          <DialogTitle>Chi tiết chấm công</DialogTitle>
          {attendanceDetail ? (
            <div className="mt-4 space-y-4">
              <div className="rounded-xl border border-border bg-canvas/50 p-4">
                <p className="font-semibold">{attendanceDetail.employee.fullName}</p>
                <p className="text-sm text-ink-muted">{new Date(attendanceDetail.workDate).toLocaleDateString("vi-VN")}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {(attendanceDetail.sessions ?? []).map((session) => (
                  <section key={session.id} className="rounded-xl border border-border p-4">
                    <h3 className="font-medium">Ca {session.sequence}</h3>
                    <div className="mt-2 grid grid-cols-2 gap-3 text-sm">
                      <div><p className="text-ink-muted">Giờ vào</p><p>{new Date(session.checkInAt).toLocaleTimeString("vi-VN")}</p></div>
                      <div><p className="text-ink-muted">Giờ ra</p><p>{session.checkOutAt ? new Date(session.checkOutAt).toLocaleTimeString("vi-VN") : "--:--"}</p></div>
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
