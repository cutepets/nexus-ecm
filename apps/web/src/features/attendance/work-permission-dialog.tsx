"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useCreateLeave, useLeaveTypes } from "@/features/leave/api";
import {
  useAttendanceList,
  useAttendanceBranchOptions,
  useCreateAttendanceApprovalRequest,
  useCreateAttendanceCorrection,
  useManualAttendanceWorkSchedules,
} from "@/features/attendance/api";
import type { RosterEntry } from "@/features/attendance/work-roster-api";

type RequestKind =
  | "MISSED_PUNCH"
  | "WRONG_SCHEDULE"
  | "OVERTIME"
  | "LEAVE"
  | "LATE_ARRIVAL";

function todayInVietnam() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function isoTime(date: string, time: string) {
  return time ? new Date(`${date}T${time}:00+07:00`).toISOString() : undefined;
}

function dateRange(from: string, to: string, maxDays: number) {
  if (!from || !to || from > to) return [];
  const dates: string[] = [];
  const cursor = new Date(`${from}T12:00:00+07:00`);
  const last = new Date(`${to}T12:00:00+07:00`);
  while (cursor <= last) {
    dates.push(
      new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(
        cursor,
      ),
    );
    if (dates.length > maxDays) return [];
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

async function compressEvidencePhoto(file: File): Promise<string> {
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
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Không thể xử lý ảnh");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.72);
}

export function WorkPermissionDialog({
  open,
  onOpenChange,
  employeeId,
  employeeName,
  workDate,
  entry,
  canRequestAttendance,
  canRequestLeave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employeeId: string;
  employeeName: string;
  workDate: string;
  entry: RosterEntry | null;
  canRequestAttendance: boolean;
  canRequestLeave: boolean;
}) {
  const [kind, setKind] = useState<RequestKind>("MISSED_PUNCH");
  const [fromDate, setFromDate] = useState(workDate);
  const [toDate, setToDate] = useState(workDate);
  const [note, setNote] = useState("");
  const [evidencePhotos, setEvidencePhotos] = useState<string[]>([]);
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [lateArrivalTime, setLateArrivalTime] = useState("");
  const [overtimeMinutes, setOvertimeMinutes] = useState("");
  const [workScheduleId, setWorkScheduleId] = useState("");
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [leaveTypeId, setLeaveTypeId] = useState("");

  const isHistorical = workDate <= todayInVietnam();
  const canRequestLateArrival = workDate >= todayInVietnam();
  const attendance = useAttendanceList(workDate, open);
  const record = attendance.data?.find(
    (item) =>
      item.employee.id === employeeId &&
      !item.isScheduledPlaceholder &&
      !item.id.startsWith("scheduled:"),
  );
  const schedules = useManualAttendanceWorkSchedules(open);
  const branches = useAttendanceBranchOptions(open);
  const leaveTypes = useLeaveTypes();
  const createApproval = useCreateAttendanceApprovalRequest();
  const createCorrection = useCreateAttendanceCorrection();
  const createLeave = useCreateLeave();
  const submittingRef = useRef(false);
  const selectedSchedule = schedules.data?.find(
    (item) => item.id === workScheduleId,
  );
  const selectedLeaveType = leaveTypes.data?.find(
    (item) => item.id === leaveTypeId,
  );
  const segmentCount =
    selectedSchedule?.secondStartTime && selectedSchedule.secondEndTime ? 2 : 1;
  const dates = useMemo(
    () => dateRange(fromDate, toDate, kind === "LATE_ARRIVAL" ? 10 : 31),
    [fromDate, kind, toDate],
  );
  const isRangeKind = kind === "LEAVE" || kind === "LATE_ARRIVAL";
  const noteValid = note.trim().length >= 5;

  useEffect(() => {
    if (!open) {
      submittingRef.current = false;
      return;
    }
    submittingRef.current = false;
    setKind(
      isHistorical
        ? "MISSED_PUNCH"
        : canRequestLeave
          ? "LEAVE"
          : "WRONG_SCHEDULE",
    );
    setFromDate(workDate);
    setToDate(workDate);
    setNote("");
    setEvidencePhotos([]);
    setCheckIn(entry?.segments[0]?.startTime ?? "");
    setCheckOut("");
    setLateArrivalTime("");
    setOvertimeMinutes("");
    setWorkScheduleId("");
    setBranchIds(entry?.segments.map((segment) => segment.branch.id) ?? []);
    setLeaveTypeId("");
  }, [canRequestLeave, entry, isHistorical, open, workDate]);

  useEffect(() => {
    if (!workScheduleId && schedules.data?.length)
      setWorkScheduleId(schedules.data[0].id);
  }, [schedules.data, workScheduleId]);

  useEffect(() => {
    if (leaveTypeId || !leaveTypes.data?.length) return;
    setLeaveTypeId(leaveTypes.data[0].id);
  }, [leaveTypeId, leaveTypes.data]);

  useEffect(() => {
    if (!selectedSchedule) return;
    const count =
      selectedSchedule.secondStartTime && selectedSchedule.secondEndTime
        ? 2
        : 1;
    setBranchIds((current) =>
      Array.from(
        { length: count },
        (_, index) =>
          current[index] ??
          entry?.segments[0]?.branch.id ??
          branches.data?.[0]?.id ??
          "",
      ),
    );
  }, [branches.data, entry?.segments, selectedSchedule]);

  const addPhotos = async (files: FileList | null) => {
    const selected = Array.from(files ?? [])
      .filter((file) => file.type.startsWith("image/"))
      .slice(0, 5 - evidencePhotos.length);
    try {
      const photos = await Promise.all(selected.map(compressEvidencePhoto));
      setEvidencePhotos((current) => [...current, ...photos].slice(0, 5));
    } catch {
      toast.error("Không thể đọc ảnh chứng minh.");
    }
  };

  const pending =
    createApproval.isPending ||
    createCorrection.isPending ||
    createLeave.isPending;

  const submit = async () => {
    if (submittingRef.current || pending || !noteValid || !dates.length) return;
    if (kind === "OVERTIME" && (!record?.checkOutAt || Number(overtimeMinutes) < 1))
      return;
    submittingRef.current = true;
    try {
      if (kind === "LEAVE") {
        await createLeave.mutateAsync({
          leaveTypeId,
          startDate: fromDate,
          endDate: toDate,
          reason: note.trim(),
          evidencePhotos,
        });
      } else if (kind === "MISSED_PUNCH") {
        await createCorrection.mutateAsync({
          workDate,
          proposedCheckIn: isoTime(workDate, checkIn),
          proposedCheckOut: isoTime(workDate, checkOut),
          reason: note.trim(),
          ...(evidencePhotos[0] ? { evidencePhoto: evidencePhotos[0] } : {}),
        });
      } else if (kind === "OVERTIME") {
        if (!record?.checkOutAt) return;
        await createApproval.mutateAsync({
          employeeId,
          attendanceId: record.id,
          workDate,
          action: "REVIEW",
          exceptionType: "OVERTIME",
          overtimeMinutes: Number(overtimeMinutes),
          note: note.trim(),
          evidencePhotos,
        });
      } else {
        const requestDates = kind === "LATE_ARRIVAL" ? dates : [workDate];
        await Promise.all(
          requestDates.map((date) =>
            createApproval.mutateAsync({
              employeeId,
              ...(date === workDate && record
                ? { attendanceId: record.id }
                : {}),
              workDate: date,
              action: "REVIEW",
              exceptionType: kind,
              note: note.trim(),
              evidencePhotos,
              ...(kind === "LATE_ARRIVAL"
                ? { proposedCheckIn: isoTime(date, lateArrivalTime) }
                : {}),
              ...(kind === "WRONG_SCHEDULE"
                ? { workScheduleId, workScheduleBranchIds: branchIds }
                : {}),
            }),
          ),
        );
      }
      onOpenChange(false);
    } catch {
      submittingRef.current = false;
      // Mutation hooks show the server's validation message and keep the form open.
    }
  };

  const invalid =
    pending ||
    !noteValid ||
    !dates.length ||
    (kind === "MISSED_PUNCH" && !checkIn && !checkOut) ||
    (kind === "WRONG_SCHEDULE" &&
      (!workScheduleId || branchIds.some((id) => !id))) ||
    (kind === "OVERTIME" &&
      (!record?.checkOutAt || Number(overtimeMinutes) < 1)) ||
    (kind === "LATE_ARRIVAL" && !lateArrivalTime) ||
    (kind === "LEAVE" &&
      (!leaveTypeId ||
        (selectedLeaveType?.requiresDoc && !evidencePhotos.length)));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto border-amber-200 bg-amber-50/40 p-6">
        <DialogTitle>Xin phép</DialogTitle>
        <DialogDescription>
          {employeeName} · {workDate} · {entry?.scheduleName ?? "Chưa xếp ca"}
        </DialogDescription>
        <div className="mt-5 space-y-4">
          <label className="block text-sm font-medium">
            Loại xin phép
            <Select
              className="mt-1"
              value={kind}
              onChange={(event) => setKind(event.target.value as RequestKind)}
            >
              {isHistorical ? (
                <>
                  {canRequestAttendance ? (
                    <>
                      <option value="MISSED_PUNCH">Báo quên chấm</option>
                      <option value="WRONG_SCHEDULE">Đổi/Bổ sung ca</option>
                      {canRequestLateArrival ? (
                        <option value="LATE_ARRIVAL">Xin đi muộn</option>
                      ) : null}
                      <option value="OVERTIME">Xin làm thêm</option>
                    </>
                  ) : null}
                </>
              ) : (
                <>
                  {canRequestLeave ? (
                    <option value="LEAVE">Xin nghỉ</option>
                  ) : null}
                  {canRequestAttendance ? (
                    <>
                      <option value="WRONG_SCHEDULE">Đổi/Bổ sung ca</option>
                      <option value="LATE_ARRIVAL">Xin đi muộn</option>
                    </>
                  ) : null}
                </>
              )}
            </Select>
          </label>

          {isRangeKind ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                Từ ngày
                <Input
                  className="mt-1"
                  type="date"
                  min={todayInVietnam()}
                  value={fromDate}
                  onChange={(event) => setFromDate(event.target.value)}
                />
              </label>
              <label className="text-sm">
                Đến ngày
                <Input
                  className="mt-1"
                  type="date"
                  min={fromDate}
                  value={toDate}
                  onChange={(event) => setToDate(event.target.value)}
                />
              </label>
            </div>
          ) : null}

          {kind === "MISSED_PUNCH" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                Giờ vào
                <input
                  className="mt-1 h-10 w-full rounded-xl border border-border bg-card px-3"
                  type="time"
                  value={checkIn}
                  onChange={(event) => setCheckIn(event.target.value)}
                />
              </label>
              <label className="text-sm">
                Giờ ra
                <input
                  className="mt-1 h-10 w-full rounded-xl border border-border bg-card px-3"
                  type="time"
                  value={checkOut}
                  onChange={(event) => setCheckOut(event.target.value)}
                />
              </label>
            </div>
          ) : null}

          {kind === "LATE_ARRIVAL" ? (
            <label className="block text-sm">
              Giờ dự kiến đến
              <input
                className="mt-1 h-10 w-full rounded-xl border border-border bg-card px-3"
                type="time"
                value={lateArrivalTime}
                onChange={(event) => setLateArrivalTime(event.target.value)}
              />
            </label>
          ) : null}

          {kind === "WRONG_SCHEDULE" ? (
            <div className="space-y-3">
              <label className="block text-sm">
                Ca muốn đổi sang
                <Select
                  className="mt-1"
                  value={workScheduleId}
                  onChange={(event) => setWorkScheduleId(event.target.value)}
                >
                  {(schedules.data ?? []).map((schedule) => (
                    <option key={schedule.id} value={schedule.id}>
                      {schedule.name} · {schedule.startTime}–{schedule.endTime}
                    </option>
                  ))}
                </Select>
              </label>
              {Array.from({ length: segmentCount }, (_, index) => (
                <label className="block text-sm" key={index}>
                  Chi nhánh
                  <Select
                    className="mt-1"
                    value={branchIds[index] ?? ""}
                    onChange={(event) =>
                      setBranchIds((current) =>
                        current.map((id, item) =>
                          item === index ? event.target.value : id,
                        ),
                      )
                    }
                  >
                    {(branches.data ?? []).map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </Select>
                </label>
              ))}
            </div>
          ) : null}

          {kind === "OVERTIME" ? (
            <label className="block text-sm">
              Số phút xin làm thêm
              <Input
                className="mt-1"
                type="number"
                min="1"
                max="1440"
                value={overtimeMinutes}
                onChange={(event) => setOvertimeMinutes(event.target.value)}
              />
              {!record?.checkOutAt ? (
                <span className="mt-1 block text-xs text-ink-muted">
                  Cần có lượt check-out trong ngày để gửi xin làm thêm.
                </span>
              ) : null}
            </label>
          ) : null}

          <label className="block text-sm font-medium">
            Nội dung
            <textarea
              className="mt-1 min-h-28 w-full rounded-xl border border-border bg-card px-3 py-2"
              minLength={5}
              maxLength={1000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <div>
            <span className="text-sm font-medium">
              Ảnh chứng minh (tùy chọn, tối đa 5 ảnh)
            </span>
            <div className="mt-1 grid grid-cols-2 gap-2">
              <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-border bg-card px-3 py-2 text-center text-sm text-ink-muted">
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="sr-only"
                  onChange={(event) => {
                    const files = event.target.files;
                    event.target.value = "";
                    void addPhotos(files);
                  }}
                />
                Chụp ảnh
              </label>
              <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-border bg-card px-3 py-2 text-center text-sm text-ink-muted">
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  onChange={(event) => {
                    const files = event.target.files;
                    event.target.value = "";
                    void addPhotos(files);
                  }}
                />
                Chọn ảnh / file
              </label>
            </div>
            {evidencePhotos.length ? (
              <div className="mt-2 grid grid-cols-3 gap-2">
                {evidencePhotos.map((photo, index) => (
                  <div
                    className="relative"
                    key={`${photo.slice(-12)}-${index}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photo}
                      alt={`Ảnh chứng minh ${index + 1}`}
                      className="aspect-square w-full rounded-lg object-cover"
                    />
                    <button
                      type="button"
                      className="absolute right-1 top-1 rounded bg-ink/70 px-1.5 text-white"
                      onClick={() =>
                        setEvidencePhotos((current) =>
                          current.filter((_, item) => item !== index),
                        )
                      }
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Hủy
            </Button>
            <Button disabled={invalid} onClick={() => void submit()}>
              {pending ? "Đang gửi…" : "Gửi xin phép"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
