"use client";

import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import type { AttendanceRecord } from "@/features/attendance/api";
import type { LeaveRequest } from "@/features/leave/api";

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
      item.proposedCheckIn && `Vào 1: ${item.proposedCheckIn}`,
      item.proposedCheckOut && `Ra 1: ${item.proposedCheckOut}`,
      item.proposedCheckIn2 && `Vào 2: ${item.proposedCheckIn2}`,
      item.proposedCheckOut2 && `Ra 2: ${item.proposedCheckOut2}`,
    ]
      .filter(Boolean)
      .join(" · ");
  if (item.type === "LATE_ARRIVAL")
    return item.proposedCheckIn
      ? `Giờ vào đề xuất: ${item.proposedCheckIn}`
      : "Xin miễn phạt đi muộn";
  return "";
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
  const status = attendance
    ? (attendance.approvalDisplayStatus ?? attendance.approvalStatus)
    : leave?.status;
  const processHref = attendance
    ? `/dashboard/absensi?mode=history&attendanceId=${encodeURIComponent(attendance.id)}&review=1`
    : leave
      ? `/dashboard/cuti/${leave.id}`
      : "#";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl p-6">
        <DialogTitle>
          {leave ? "Chi tiết đơn xin phép" : "Chi tiết đơn xin duyệt"}
        </DialogTitle>
        {attendance ? (
          <div className="mt-4 space-y-4">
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
            {attendance.approvalRequestNote ? (
              <p className="rounded-xl border border-border p-4 text-sm">
                {attendance.approvalRequestNote}
              </p>
            ) : null}
            <div className="space-y-2">
              {(attendance.approvalItems ?? []).map((item, index) => (
                <div
                  key={`${item.type}-${index}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4"
                >
                  <div>
                    <p className="font-medium">
                      {ATTENDANCE_REASON[item.type] ?? item.type}
                    </p>
                    {attendanceItemDetail(item) ? (
                      <p className="mt-1 text-sm text-ink-muted">
                        {attendanceItemDetail(item)}
                      </p>
                    ) : null}
                    {item.note ? (
                      <p className="mt-1 text-sm text-ink-muted">{item.note}</p>
                    ) : null}
                  </div>
                  <StatusBadge status={item.decision} />
                </div>
              ))}
            </div>
            {attendance.approvalReviewNote ? (
              <p className="text-sm text-ink-muted">
                Phản hồi: {attendance.approvalReviewNote}
              </p>
            ) : null}
          </div>
        ) : leave ? (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas/50 p-4">
              <div>
                <p className="font-semibold">{leave.employee.fullName}</p>
                <p className="text-sm text-ink-muted">
                  {leave.leaveType.name} ·{" "}
                  {new Date(leave.startDate).toLocaleDateString("vi-VN")} –{" "}
                  {new Date(leave.endDate).toLocaleDateString("vi-VN")}
                </p>
              </div>
              <StatusBadge status={leave.status} />
            </div>
            <section className="rounded-xl border border-border p-4">
              <h3 className="font-medium">Nội dung</h3>
              <p className="mt-2 whitespace-pre-wrap text-sm text-ink-muted">
                {leave.reason}
              </p>
            </section>
            {leave.evidencePhotos?.length ? (
              <section className="rounded-xl border border-border p-4">
                <h3 className="mb-3 font-medium">Ảnh chứng minh</h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {leave.evidencePhotos.map((photo, index) => (
                    <a
                      key={`${photo.slice(-12)}-${index}`}
                      href={photo}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <img
                        src={photo}
                        alt={`Ảnh chứng minh ${index + 1}`}
                        className="aspect-square w-full rounded-lg object-cover"
                      />
                    </a>
                  ))}
                </div>
              </section>
            ) : null}
            {leave.events?.length ? (
              <ol className="space-y-2 border-l border-border pl-3 text-sm text-ink-muted">
                {leave.events.map((event) => (
                  <li key={event.id}>
                    {event.actor?.fullName ?? "Hệ thống"} ·{" "}
                    {new Date(event.createdAt).toLocaleString("vi-VN")}
                    {event.comment ? ` · ${event.comment}` : ""}
                  </li>
                ))}
              </ol>
            ) : null}
          </div>
        ) : null}
        {value ? (
          <div className="mt-5 flex justify-end">
            <Button asChild>
              <a href={processHref}>
                <ExternalLink /> Xử lý phiếu
              </a>
            </Button>
          </div>
        ) : null}
      </DialogContent>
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
