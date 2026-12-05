"use client";

import { useEffect, useRef, useState } from "react";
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
import { TimeInput } from "@/components/ui/time-input";
import { useEmployees } from "@/features/employees/api";
import { useBranches } from "@/features/settings/api";
import { vnIsoFromWorkDateAndTime } from "@/lib/vn-time";
import {
  type AttendanceCheckResult,
  useCreateAttendanceApprovalRequest,
  useCreateAttendanceCorrection,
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

function isCompleteTime(value: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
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
  const [reviewLateArrivalTime, setReviewLateArrivalTime] = useState("");
  const [reviewEvidencePhotos, setReviewEvidencePhotos] = useState<string[]>(
    [],
  );
  const requestApproval = useCreateAttendanceApprovalRequest();
  const createCorrection = useCreateAttendanceCorrection();
  const submittingRef = useRef(false);
  useEffect(() => {
    if (!open) submittingRef.current = false;
  }, [open]);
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

  const selectedWrongSchedule = workSchedules?.find(
    (schedule) => schedule.id === reviewWorkScheduleId,
  );
  const wrongScheduleSegmentCount =
    selectedWrongSchedule?.secondStartTime &&
    selectedWrongSchedule?.secondEndTime
      ? 2
      : 1;

  useEffect(() => {
    if (reviewReason !== "WRONG_SCHEDULE" || !selectedWrongSchedule || !branches?.length) return;
    setReviewWorkScheduleBranchIds((current) =>
      Array.from(
        { length: wrongScheduleSegmentCount },
        (_, index) => current[index] || branches[0]?.id || "",
      ),
    );
  }, [branches, reviewReason, selectedWrongSchedule, wrongScheduleSegmentCount]);

  useEffect(() => {
    if (reviewReason !== "LATE_ARRIVAL") return;
    setReviewLateArrivalTime((current) => current || inputTimeOf(record.checkInAt) || "");
  }, [record.checkInAt, reviewReason]);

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
  }, [record, reviewReason, workSchedules]);

  const submitReviewRequest = () => {
    if (
      submittingRef.current ||
      requestApproval.isPending ||
      createCorrection.isPending ||
      !reviewReason ||
      reviewNote.trim().length < 5
    )
      return;
    const workDate = record.workDate.slice(0, 10);
    const toIso = (time: string) => vnIsoFromWorkDateAndTime(workDate, time);
    submittingRef.current = true;
    if (reviewReason === "MISSED_PUNCH") {
      createCorrection.mutate(
        {
          workDate,
          proposedCheckIn: toIso(reviewCheckInTime),
          proposedCheckOut: toIso(reviewCheckOutTime),
          reason: reviewNote.trim(),
          ...(reviewEvidencePhotos[0] || photo
            ? { evidencePhoto: reviewEvidencePhotos[0] ?? photo }
            : {}),
        },
        {
          onSuccess: () => {
            onOpenChange(false);
            onSubmitted();
          },
          onError: () => {
            submittingRef.current = false;
          },
        },
      );
      return;
    }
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
              workScheduleBranchIds: reviewWorkScheduleBranchIds.slice(
                0,
                wrongScheduleSegmentCount,
              ),
            }
          : {}),
        ...(reviewReason === "LATE_ARRIVAL" &&
        isCompleteTime(reviewLateArrivalTime)
          ? {
              proposedCheckIn: toIso(reviewLateArrivalTime),
            }
          : {}),
        deviceInfo: { userAgent: navigator.userAgent, attendanceId: record.id },
      },
      {
        onSuccess: () => {
          onOpenChange(false);
          onSubmitted();
        },
        onError: () => {
          submittingRef.current = false;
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
      <DialogContent className="max-h-[90dvh] overflow-y-auto p-6 text-left">
        <DialogTitle>Xin duyệt chấm công</DialogTitle>
        <DialogDescription className="sr-only">
          Chọn lý do và nhập giải trình để gửi yêu cầu duyệt cho lượt chấm công này.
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
              <Label>Chi nhánh</Label>
              <Select value={reviewBranchLocationId} onChange={(event) => setReviewBranchLocationId(event.target.value)}>
                <option value="">Chọn điểm chấm công</option>
                {eligibleLocations?.map((location) => <option key={location.id} value={location.id}>{location.branchName}</option>)}
              </Select>
            </div>
          ) : null}
          {reviewReason === "WRONG_SCHEDULE" ? (
            <div className="space-y-3">
              <div>
                <Label htmlFor="review-work-schedule">Ca làm thay thế *</Label>
                <Select
                  id="review-work-schedule"
                  className="mt-1"
                  value={reviewWorkScheduleId}
                  onChange={(event) => setReviewWorkScheduleId(event.target.value)}
                >
                  <option value="">Chọn ca cần đổi sang</option>
                  {workSchedules?.map((schedule) => (
                    <option key={schedule.id} value={schedule.id}>
                      {schedule.name} · {schedule.startTime}–{schedule.endTime}
                      {schedule.secondStartTime && schedule.secondEndTime
                        ? ` · ${schedule.secondStartTime}–${schedule.secondEndTime}`
                        : ""}
                    </option>
                  ))}
                </Select>
              </div>
              {reviewWorkScheduleId ? (
                <div
                  className={
                    wrongScheduleSegmentCount === 2
                      ? "grid gap-3 sm:grid-cols-2"
                      : "space-y-3"
                  }
                >
                  {Array.from(
                    { length: wrongScheduleSegmentCount },
                    (_, index) => (
                      <div key={index}>
                        <Label htmlFor={`review-schedule-branch-${index}`}>
                          {wrongScheduleSegmentCount === 2
                            ? `Chi nhánh ca ${index + 1} *`
                            : "Chi nhánh làm việc *"}
                        </Label>
                        <Select
                          id={`review-schedule-branch-${index}`}
                          className="mt-1"
                          value={
                            reviewWorkScheduleBranchIds[index] ??
                            branches?.[0]?.id ??
                            ""
                          }
                          onChange={(event) =>
                            setReviewWorkScheduleBranchIds((current) => {
                              const next = Array.from(
                                { length: wrongScheduleSegmentCount },
                                (_, i) => current[i] ?? branches?.[0]?.id ?? "",
                              );
                              next[index] = event.target.value;
                              return next;
                            })
                          }
                        >
                          <option value="">Chọn chi nhánh</option>
                          {branches?.map((branch) => (
                            <option key={branch.id} value={branch.id}>
                              {branch.name}
                            </option>
                          ))}
                        </Select>
                      </div>
                    ),
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
          {reviewReason === "LATE_ARRIVAL" ? (
            <div>
              <Label htmlFor="review-late-time">Giờ dự kiến đến *</Label>
              <TimeInput
                id="review-late-time"
                aria-label="Giờ dự kiến đến"
                showSeconds={false}
                required
                className="mt-1 h-10"
                value={reviewLateArrivalTime}
                onChange={setReviewLateArrivalTime}
              />
            </div>
          ) : null}
          {reviewReason === "MISSED_PUNCH" ? (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="review-check-in">Giờ vào</Label>
                <TimeInput
                  id="review-check-in"
                  aria-label="Giờ vào"
                  showSeconds={false}
                  className="mt-1 h-10"
                  value={reviewCheckInTime}
                  onChange={setReviewCheckInTime}
                />
              </div>
              <div>
                <Label htmlFor="review-check-out">Giờ ra</Label>
                <TimeInput
                  id="review-check-out"
                  aria-label="Giờ ra"
                  showSeconds={false}
                  className="mt-1 h-10"
                  value={reviewCheckOutTime}
                  onChange={setReviewCheckOutTime}
                />
              </div>
            </div>
          ) : null}
          <div>
            <Label>Nội dung giải trình</Label>
            <textarea value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} minLength={5} maxLength={1000} placeholder="Ví dụ: Hôm nay làm thay ca chiều theo phân công của quản lý." className="min-h-24 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm" />
          </div>
          <div className="space-y-2">
            <Label>Ảnh chứng minh (tùy chọn, tối đa 5 ảnh)</Label>
            <label className="flex cursor-pointer items-center justify-center rounded-xl border border-dashed border-border bg-canvas px-3 py-4 text-sm font-medium text-ink-muted hover:bg-canvas/70">
              <Camera className="mr-2 size-4" /> Chọn ảnh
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
            ) : null}
          </div>
          <div className="flex justify-end gap-2">
            <DialogClose asChild><Button type="button" variant="secondary">Hủy</Button></DialogClose>
            <Button
              type="button"
              disabled={
                requestApproval.isPending ||
                createCorrection.isPending ||
                !reviewReason ||
                reviewNote.trim().length < 5 ||
                (reviewReason === "FACE_UNRECOGNIZED" && !reviewTargetEmployeeId) ||
                (reviewReason === "GPS_UNAVAILABLE" && !reviewBranchLocationId) ||
                (reviewReason === "WRONG_SCHEDULE" &&
                  (!reviewWorkScheduleId ||
                    reviewWorkScheduleBranchIds
                      .slice(0, wrongScheduleSegmentCount)
                      .some((id) => !id))) ||
                (reviewReason === "LATE_ARRIVAL" &&
                  !isCompleteTime(reviewLateArrivalTime)) ||
                (reviewReason === "MISSED_PUNCH" &&
                  !isCompleteTime(reviewCheckInTime) &&
                  !isCompleteTime(reviewCheckOutTime))
              }
              onClick={submitReviewRequest}
            >
              {requestApproval.isPending || createCorrection.isPending
                ? "Đang gửi…"
                : "Gửi phiếu"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
