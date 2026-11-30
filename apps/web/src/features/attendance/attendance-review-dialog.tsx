"use client";

import { useEffect, useState } from "react";
import { Camera } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useEmployees } from "@/features/employees/api";
import { useBranches } from "@/features/settings/api";
import {
  type AttendanceCheckResult,
  useCreateAttendanceApprovalRequest,
  useEligibleLocations,
  useManualAttendanceWorkSchedules,
} from "./api";

const REVIEW_REASON_OPTIONS: Array<{
  value: NonNullable<AttendanceCheckResult["exceptionType"]>;
  label: string;
}> = [
  { value: "WRONG_SCHEDULE", label: "Đổi ca / sai ca" },
  { value: "GPS_UNAVAILABLE", label: "Lỗi GPS hoặc vị trí" },
  { value: "FACE_UNRECOGNIZED", label: "Lỗi nhận diện khuôn mặt" },
  { value: "MISSED_PUNCH", label: "Quên chấm công" },
  { value: "LATE_ARRIVAL", label: "Xin đi muộn (miễn phạt)" },
  { value: "OTHER", label: "Lý do khác" },
];

interface AttendanceReviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: AttendanceCheckResult;
  employeeId?: string;
  kind: "check-in" | "check-out";
  coords: { lat: number; lng: number; accuracyMeters: number } | null;
  photo?: string;
  onSubmitted: () => void;
}

function inputTimeOf(value?: string | null) {
  return value
    ? new Date(value).toLocaleTimeString("en-GB", {
        timeZone: "Asia/Ho_Chi_Minh",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "";
}

export function AttendanceReviewDialog({
  open,
  onOpenChange,
  record,
  employeeId,
  kind,
  coords,
  photo,
  onSubmitted,
}: AttendanceReviewDialogProps) {
  const [reviewReason, setReviewReason] = useState<
    NonNullable<AttendanceCheckResult["exceptionType"]> | ""
  >("");
  const [reviewNote, setReviewNote] = useState("");
  const [reviewTargetEmployeeId, setReviewTargetEmployeeId] = useState("");
  const [reviewBranchLocationId, setReviewBranchLocationId] = useState("");
  const [reviewWorkScheduleId, setReviewWorkScheduleId] = useState("");
  const [reviewWorkScheduleBranchIds, setReviewWorkScheduleBranchIds] =
    useState<string[]>([]);
  const [reviewCheckInTime, setReviewCheckInTime] = useState("");
  const [reviewCheckOutTime, setReviewCheckOutTime] = useState("");
  const [reviewCheckIn2Time, setReviewCheckIn2Time] = useState("");
  const [reviewCheckOut2Time, setReviewCheckOut2Time] = useState("");
  const [reviewEvidencePhotos, setReviewEvidencePhotos] = useState<string[]>(
    [],
  );
  const requestApproval = useCreateAttendanceApprovalRequest();
  const { data: employees } = useEmployees(
    { pageSize: 100, sortBy: "fullName", sortOrder: "asc" },
    reviewReason === "FACE_UNRECOGNIZED",
  );
  const selectedEmployeeId = employeeId ?? "";
  const { data: eligibleLocations } = useEligibleLocations(selectedEmployeeId);
  const { data: workSchedules } = useManualAttendanceWorkSchedules(
    Boolean(selectedEmployeeId) &&
      (reviewReason === "WRONG_SCHEDULE" || reviewReason === "MISSED_PUNCH"),
  );
  const { data: branches } = useBranches(reviewReason === "WRONG_SCHEDULE");

  useEffect(() => {
    if (reviewReason !== "MISSED_PUNCH") return;
    const assignedSchedule = workSchedules?.find(
      (schedule) =>
        schedule.name ===
        (record.manualWorkScheduleName ?? record.workScheduleName),
    );
    setReviewCheckInTime(
      (current) =>
        current || inputTimeOf(record.checkInAt) || assignedSchedule?.startTime || "",
    );
    setReviewCheckOutTime(
      (current) =>
        current || inputTimeOf(record.checkOutAt) || assignedSchedule?.endTime || "",
    );
    setReviewCheckIn2Time(
      (current) =>
        current ||
        inputTimeOf(record.sessions?.find((session) => session.sequence === 2)?.checkInAt) ||
        assignedSchedule?.secondStartTime ||
        "",
    );
    setReviewCheckOut2Time(
      (current) =>
        current ||
        inputTimeOf(record.sessions?.find((session) => session.sequence === 2)?.checkOutAt) ||
        assignedSchedule?.secondEndTime ||
        "",
    );
  }, [record, reviewReason, workSchedules]);

  const submitReviewRequest = () => {
    if (!reviewReason || reviewNote.trim().length < 5) return;
    const workDate = record.workDate.slice(0, 10);
    const toIso = (time: string) => new Date(`${workDate}T${time}`).toISOString();
    requestApproval.mutate(
      {
        employeeId: record.employee.id,
        attendanceId: record.id,
        action: "REVIEW",
        exceptionType: reviewReason,
        note: reviewNote.trim(),
        lat: coords?.lat,
        lng: coords?.lng,
        accuracyMeters: coords?.accuracyMeters,
        photo,
        ...(reviewEvidencePhotos.length
          ? { evidencePhotos: reviewEvidencePhotos }
          : {}),
        ...(reviewReason === "FACE_UNRECOGNIZED" && reviewTargetEmployeeId
          ? { targetEmployeeId: reviewTargetEmployeeId }
          : {}),
        ...(reviewReason === "GPS_UNAVAILABLE" && reviewBranchLocationId
          ? {
              branchLocationId: reviewBranchLocationId,
              appliesTo: kind === "check-in" ? ("CHECK_IN" as const) : ("CHECK_OUT" as const),
            }
          : {}),
        ...(reviewReason === "WRONG_SCHEDULE" && reviewWorkScheduleId
          ? {
              workScheduleId: reviewWorkScheduleId,
              workScheduleBranchIds: reviewWorkScheduleBranchIds,
            }
          : {}),
        ...(reviewReason === "MISSED_PUNCH" && reviewCheckInTime
          ? { proposedCheckIn: toIso(reviewCheckInTime) }
          : {}),
        ...(reviewReason === "MISSED_PUNCH" && reviewCheckOutTime
          ? { proposedCheckOut: toIso(reviewCheckOutTime) }
          : {}),
        ...(reviewReason === "MISSED_PUNCH" && reviewCheckIn2Time
          ? { proposedCheckIn2: toIso(reviewCheckIn2Time) }
          : {}),
        ...(reviewReason === "MISSED_PUNCH" && reviewCheckOut2Time
          ? { proposedCheckOut2: toIso(reviewCheckOut2Time) }
          : {}),
        deviceInfo: { userAgent: navigator.userAgent, attendanceId: record.id },
      },
      {
        onSuccess: () => {
          onOpenChange(false);
          onSubmitted();
        },
      },
    );
  };

  const addEvidencePhotos = (files: FileList | null) => {
    const picked = Array.from(files ?? []).filter((file) =>
      file.type.startsWith("image/"),
    );
    const remaining = 5 - reviewEvidencePhotos.length;
    if (!picked.length || remaining <= 0) return;
    void Promise.all(
      picked.slice(0, remaining).map(
        (file) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
          }),
      ),
    ).then((photos) =>
      setReviewEvidencePhotos((current) => [...current, ...photos].slice(0, 5)),
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-6 text-left">
        <DialogTitle>Xin duyệt chấm công</DialogTitle>
        <DialogDescription className="mt-1 text-sm text-ink-muted">
          Yêu cầu được gửi đến quản lý ở trạng thái chờ duyệt; thời gian vừa chấm không bị thay đổi.
        </DialogDescription>
        <div className="mt-5 space-y-4">
          <fieldset>
            <legend className="text-sm font-medium">Lý do</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {REVIEW_REASON_OPTIONS.map((option) => (
                <label key={option.value} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                  <input type="radio" name="attendance-review-reason" checked={reviewReason === option.value} onChange={() => setReviewReason(option.value)} />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
          {reviewReason === "FACE_UNRECOGNIZED" ? (
            <div>
              <Label>Tài khoản cần ghi nhận lượt chấm</Label>
              <Select value={reviewTargetEmployeeId} onChange={(event) => setReviewTargetEmployeeId(event.target.value)}>
                <option value="">Chọn nhân viên</option>
                {employees?.items.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName} · {employee.employeeNo}</option>)}
              </Select>
            </div>
          ) : null}
          {reviewReason === "GPS_UNAVAILABLE" ? (
            <div>
              <Label>Chi nhánh / điểm chấm công</Label>
              <Select value={reviewBranchLocationId} onChange={(event) => setReviewBranchLocationId(event.target.value)}>
                <option value="">Chọn điểm chấm công</option>
                {eligibleLocations?.map((location) => <option key={location.id} value={location.id}>{location.branchName} · {location.name}</option>)}
              </Select>
            </div>
          ) : null}
          {reviewReason === "WRONG_SCHEDULE" ? (
            <div>
              <Label>Ca làm thay thế</Label>
              <Select value={reviewWorkScheduleId} onChange={(event) => setReviewWorkScheduleId(event.target.value)}>
                <option value="">Chọn ca cần đổi sang</option>
                {workSchedules?.map((schedule) => <option key={schedule.id} value={schedule.id}>{schedule.name} · {schedule.startTime}–{schedule.endTime}</option>)}
              </Select>
              <p className="mt-1 text-xs text-ink-muted">Khi quản lý duyệt, ca này sẽ được áp vào lượt chấm của ngày hiện tại.</p>
              {(workSchedules?.find((schedule) => schedule.id === reviewWorkScheduleId)?.secondStartTime ? [0, 1] : [0]).map((index) => (
                <Select key={index} value={reviewWorkScheduleBranchIds[index] ?? branches?.[0]?.id ?? ""} onChange={(event) => setReviewWorkScheduleBranchIds((current) => { const next = [...current]; next[index] = event.target.value; return next; })}>
                  <option value="">Chọn cửa hàng khung {index + 1}</option>
                  {branches?.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                </Select>
              ))}
            </div>
          ) : null}
          {reviewReason === "MISSED_PUNCH" ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {([["In 1", reviewCheckInTime, setReviewCheckInTime], ["Out 1", reviewCheckOutTime, setReviewCheckOutTime], ["In 2", reviewCheckIn2Time, setReviewCheckIn2Time], ["Out 2", reviewCheckOut2Time, setReviewCheckOut2Time]] as const).map(([label, value, setValue]) => (
                <label key={label}><Label>{label}</Label><input type="time" value={value} onChange={(event) => setValue(event.target.value)} className="mt-1 h-10 w-full rounded-xl border border-border bg-card px-3 text-sm" /></label>
              ))}
              <p className="col-span-2 text-xs text-ink-muted sm:col-span-4">Ca thường dùng In 1/Out 1; ca gãy có thể bổ sung In 2/Out 2.</p>
            </div>
          ) : null}
          <div>
            <Label>Nội dung giải trình</Label>
            <textarea value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} minLength={5} maxLength={1000} placeholder="Ví dụ: Hôm nay làm thay ca chiều theo phân công của quản lý." className="min-h-24 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm" />
          </div>
          <div className="space-y-2">
            <Label>Ảnh chứng minh (tùy chọn, tối đa 5 ảnh)</Label>
            <label className="flex cursor-pointer items-center justify-center rounded-xl border border-dashed border-border bg-canvas px-3 py-4 text-sm font-medium text-ink-muted hover:bg-canvas/70">
              <Camera className="mr-2 size-4" /> Tải lên / chụp ảnh chứng minh
              <input type="file" accept="image/*" capture="environment" multiple className="sr-only" onChange={(event) => addEvidencePhotos(event.target.files)} />
            </label>
            {reviewEvidencePhotos.length ? (
              <div className="grid grid-cols-3 gap-2">
                {reviewEvidencePhotos.map((photo, index) => <div key={`${photo.slice(-16)}-${index}`} className="relative overflow-hidden rounded-lg border border-border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo} alt={`Ảnh chứng minh ${index + 1}`} className="aspect-square w-full object-cover" />
                  <button type="button" className="absolute right-1 top-1 rounded bg-ink/75 px-1.5 py-0.5 text-xs text-white" onClick={() => setReviewEvidencePhotos((photos) => photos.filter((_, itemIndex) => itemIndex !== index))}>×</button>
                </div>)}
              </div>
            ) : <p className="text-xs text-ink-muted">Có thể bổ sung khi quản lý yêu cầu. Ảnh này tách riêng với ảnh camera khi chấm.</p>}
          </div>
          <div className="flex justify-end gap-2">
            <DialogClose asChild><Button type="button" variant="secondary">Hủy</Button></DialogClose>
            <Button type="button" disabled={requestApproval.isPending || !reviewReason || reviewNote.trim().length < 5 || (reviewReason === "FACE_UNRECOGNIZED" && !reviewTargetEmployeeId) || (reviewReason === "GPS_UNAVAILABLE" && !reviewBranchLocationId) || (reviewReason === "WRONG_SCHEDULE" && !reviewWorkScheduleId) || (reviewReason === "MISSED_PUNCH" && !reviewCheckInTime && !reviewCheckOutTime && !reviewCheckIn2Time && !reviewCheckOut2Time)} onClick={submitReviewRequest}>
              {requestApproval.isPending ? "Đang gửi…" : "Gửi xin duyệt"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
