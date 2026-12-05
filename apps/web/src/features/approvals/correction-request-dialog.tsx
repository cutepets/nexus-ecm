"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Camera,
  ImagePlus,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  ATTENDANCE_CORRECTION_TYPES,
  type AttendanceCorrectionType,
} from "@nexus/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { TimeInput } from "@/components/ui/time-input";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  type AttendanceCorrectionRequest,
  useAttendanceBranchOptions,
  useAttendanceCorrectionDetail,
  useCreateAttendanceCorrection,
  useDeleteAttendanceCorrection,
  useManualAttendanceWorkSchedules,
  useReviewAttendanceCorrection,
  useUpdateAttendanceCorrection,
} from "@/features/attendance/api";
import { useAuthStore } from "@/stores/auth-store";
import {
  formatVnDate,
  formatVnDateTime,
  formatVnTime,
  vnIsoFromWorkDateAndTime,
  vnTodayIso,
} from "@/lib/vn-time";

export const CORRECTION_REQUEST_TYPE_LABEL: Record<
  AttendanceCorrectionType,
  string
> = {
  MISSED_PUNCH: "Bù công",
  LATE_ARRIVAL: "Xin đi muộn",
  EARLY_LEAVE: "Xin về sớm",
  OVERTIME: "Làm thêm giờ",
  SCHEDULE_CHANGE: "Đổi / bổ sung ca",
};

const CORRECTION_HISTORY_LABEL: Record<string, string> = {
  CREATED: "Gửi đơn duyệt công",
  UPDATED: "Cập nhật đơn",
  APPROVED: "Duyệt",
  REJECTED: "Từ chối",
  REQUESTED_MORE_INFO: "Yêu cầu bổ sung",
};

function isCompleteTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

function timeToMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

async function readSinglePhoto(file: File): Promise<string> {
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
  return canvas.toDataURL("image/jpeg", 0.75);
}

export function CorrectionRequestDialog({
  open,
  onOpenChange,
  request,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: AttendanceCorrectionRequest | null;
}) {
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const user = useAuthStore((s) => s.user);
  const employeeId = user?.employeeId;
  const canReview = hasPermission("attendance:review");
  const canCreate = hasPermission("attendance:create");
  const canViewDailyTimesheet =
    hasPermission("attendance:update") ||
    canReview ||
    (hasPermission("timesheet:read") && hasPermission("attendance:read"));

  const detailQuery = useAttendanceCorrectionDetail(
    request?.id ?? "",
    Boolean(open && request?.id),
  );
  const detailed = detailQuery.data ?? request;

  const ownerEmployeeId = detailed?.employee?.id ?? detailed?.employeeId;
  const isOwner = Boolean(
    detailed && employeeId && ownerEmployeeId === employeeId,
  );
  const isEditableStatus = Boolean(
    detailed && ["PENDING", "NEEDS_MORE_INFO"].includes(detailed.status),
  );
  const canEdit = Boolean(isOwner && canCreate && isEditableStatus);
  const canDeleteAny = Boolean(
    user?.isSuperAdmin ||
      user?.roles.includes("admin") ||
      user?.roles.includes("ADMIN") ||
      user?.permissionScopes?.["attendance:delete"] === "ALL" ||
      user?.permissionScopes?.["attendance:review"] === "ALL" ||
      (user?.roles.includes("hr") &&
        user?.permissionScopes?.["attendance:read"] === "ALL"),
  );
  const canWithdraw = Boolean(
    isEditableStatus && ((isOwner && canCreate) || canDeleteAny),
  );
  const canProcess = Boolean(
    canReview &&
      detailed &&
      (detailed.status === "PENDING" || detailed.status === "NEEDS_MORE_INFO"),
  );

  const [editing, setEditing] = useState(false);
  const [confirmWithdrawOpen, setConfirmWithdrawOpen] = useState(false);
  const [workScheduleId, setWorkScheduleId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [secondBranchId, setSecondBranchId] = useState("");
  const [showShift2, setShowShift2] = useState(false);
  const [checkIn1, setCheckIn1] = useState("");
  const [checkOut1, setCheckOut1] = useState("");
  const [checkIn2, setCheckIn2] = useState("");
  const [checkOut2, setCheckOut2] = useState("");
  const [overtimeMinutes, setOvertimeMinutes] = useState("");
  const [reason, setReason] = useState("");
  const [removedPhotoIndexes, setRemovedPhotoIndexes] = useState<number[]>([]);
  const [newPhotos, setNewPhotos] = useState<string[]>([]);
  const [reviewNote, setReviewNote] = useState("");
  const [approvedOvertimeMinutes, setApprovedOvertimeMinutes] = useState("");

  const { data: schedules } = useManualAttendanceWorkSchedules(open && editing);
  const { data: branches } = useAttendanceBranchOptions(open && editing);

  const updateCorrection = useUpdateAttendanceCorrection();
  const deleteCorrection = useDeleteAttendanceCorrection();
  const reviewCorrection = useReviewAttendanceCorrection();
  const submittingRef = useRef(false);

  const existingPhotos = useMemo(() => {
    if (!detailed) return [];
    if (detailed.evidencePhotos?.length) return detailed.evidencePhotos;
    return detailed.evidencePhoto ? [detailed.evidencePhoto] : [];
  }, [detailed]);

  const keptExistingPhotos = useMemo(
    () =>
      existingPhotos
        .map((url, index) => ({ url, index }))
        .filter((item) => !removedPhotoIndexes.includes(item.index)),
    [existingPhotos, removedPhotoIndexes],
  );

  const totalEditPhotoCount = keptExistingPhotos.length + newPhotos.length;

  useEffect(() => {
    if (!open || !detailed) {
      submittingRef.current = false;
      setConfirmWithdrawOpen(false);
      return;
    }
    submittingRef.current = false;
    setEditing(false);
    setConfirmWithdrawOpen(false);
    setWorkScheduleId(detailed.workScheduleId ?? detailed.workSchedule?.id ?? "");
    setBranchId(detailed.branchId ?? detailed.branch?.id ?? "");
    setSecondBranchId(
      detailed.secondBranchId ?? detailed.secondBranch?.id ?? "",
    );
    setShowShift2(
      Boolean(
        detailed.proposedCheckIn2 ||
          detailed.proposedCheckOut2 ||
          detailed.secondBranchId ||
          detailed.secondBranch?.id ||
          (detailed.workSchedule?.secondStartTime &&
            detailed.workSchedule?.secondEndTime),
      ),
    );
    setCheckIn1(formatVnTime(detailed.proposedCheckIn, { seconds: false }));
    setCheckOut1(formatVnTime(detailed.proposedCheckOut, { seconds: false }));
    setCheckIn2(formatVnTime(detailed.proposedCheckIn2, { seconds: false }));
    setCheckOut2(formatVnTime(detailed.proposedCheckOut2, { seconds: false }));
    setOvertimeMinutes(
      detailed.overtimeMinutes ? String(detailed.overtimeMinutes) : "",
    );
    setReason(detailed.reason ?? "");
    setRemovedPhotoIndexes([]);
    setNewPhotos([]);
    setReviewNote("");
    setApprovedOvertimeMinutes(
      detailed.overtimeMinutes ? String(detailed.overtimeMinutes) : "",
    );
  }, [detailed, open]);

  const editTimeError = useMemo(() => {
    if (!editing) return "";
    const fields = [
      checkIn1,
      checkOut1,
      ...(showShift2 ? [checkIn2, checkOut2] : []),
    ];
    const filled = fields.filter((v) => v.trim().length > 0);
    if (filled.some((v) => !isCompleteTime(v))) {
      return "Vui lòng nhập đủ giờ và phút (HH:mm).";
    }
    if (
      isCompleteTime(checkIn1) &&
      isCompleteTime(checkOut1) &&
      timeToMinutes(checkOut1) <= timeToMinutes(checkIn1)
    ) {
      return "Giờ ra ca 1 phải sau giờ vào ca 1.";
    }
    if (
      showShift2 &&
      isCompleteTime(checkIn2) &&
      isCompleteTime(checkOut2) &&
      timeToMinutes(checkOut2) <= timeToMinutes(checkIn2)
    ) {
      return "Giờ ra ca 2 phải sau giờ vào ca 2.";
    }
    return "";
  }, [checkIn1, checkIn2, checkOut1, checkOut2, editing, showShift2]);

  if (!detailed) return null;

  const requestType: AttendanceCorrectionType =
    detailed.requestType ?? ATTENDANCE_CORRECTION_TYPES[0];
  const workDate = detailed.workDate.slice(0, 10);
  const history = detailed.history ?? [];
  const primaryBranchId = detailed.employee?.primaryBranchId ?? null;
  const isBranch1Cover = Boolean(
    detailed.branchId &&
      primaryBranchId &&
      detailed.branchId !== primaryBranchId,
  );
  const isBranch2Cover = Boolean(
    detailed.secondBranchId &&
      primaryBranchId &&
      detailed.secondBranchId !== primaryBranchId,
  );

  const hasAnyTime = Boolean(
    isCompleteTime(checkIn1) ||
      isCompleteTime(checkOut1) ||
      (showShift2 && (isCompleteTime(checkIn2) || isCompleteTime(checkOut2))),
  );
  const canSaveEdit = (() => {
    if (updateCorrection.isPending || Boolean(editTimeError)) return false;
    if (reason.trim().length < 5 || reason.trim().length > 1000) return false;
    if (requestType === "MISSED_PUNCH") return hasAnyTime;
    if (requestType === "LATE_ARRIVAL") return isCompleteTime(checkIn1);
    if (requestType === "EARLY_LEAVE") return isCompleteTime(checkOut1);
    if (requestType === "OVERTIME") {
      const ot = Number(overtimeMinutes);
      return (Number.isInteger(ot) && ot >= 1 && ot <= 1440) || hasAnyTime;
    }
    if (requestType === "SCHEDULE_CHANGE") {
      return Boolean(workScheduleId || branchId || secondBranchId || hasAnyTime);
    }
    return hasAnyTime;
  })();

  const addEditPhotos = async (files: FileList | null) => {
    const remaining = 5 - totalEditPhotoCount;
    if (remaining <= 0) return;
    const picked = Array.from(files ?? [])
      .filter((file) => file.type.startsWith("image/"))
      .slice(0, remaining);
    if (!picked.length) return;
    try {
      const compressed = await Promise.all(picked.map(readSinglePhoto));
      setNewPhotos((current) => [...current, ...compressed].slice(0, remaining));
    } catch {
      toast.error("Không thể đọc ảnh minh chứng.");
    }
  };

  const saveEdit = () => {
    if (submittingRef.current || !canSaveEdit) return;
    submittingRef.current = true;
    updateCorrection.mutate(
      {
        id: detailed.id,
        requestType,
        workScheduleId: workScheduleId || null,
        branchId: branchId || null,
        secondBranchId: showShift2 && secondBranchId ? secondBranchId : null,
        proposedCheckIn: isCompleteTime(checkIn1)
          ? vnIsoFromWorkDateAndTime(workDate, checkIn1)
          : null,
        proposedCheckOut: isCompleteTime(checkOut1)
          ? vnIsoFromWorkDateAndTime(workDate, checkOut1)
          : null,
        proposedCheckIn2:
          showShift2 && isCompleteTime(checkIn2)
            ? vnIsoFromWorkDateAndTime(workDate, checkIn2)
            : null,
        proposedCheckOut2:
          showShift2 && isCompleteTime(checkOut2)
            ? vnIsoFromWorkDateAndTime(workDate, checkOut2)
            : null,
        ...(requestType === "OVERTIME" && overtimeMinutes
          ? { overtimeMinutes: Number(overtimeMinutes) }
          : {}),
        reason: reason.trim(),
        ...(removedPhotoIndexes.length
          ? { removeEvidencePhotoIndexes: removedPhotoIndexes }
          : {}),
        ...(newPhotos.length ? { evidencePhotos: newPhotos } : {}),
      },
      {
        onSuccess: () => {
          setEditing(false);
          setRemovedPhotoIndexes([]);
          setNewPhotos([]);
        },
        onSettled: () => {
          submittingRef.current = false;
        },
      },
    );
  };

  const handleWithdraw = () => {
    if (submittingRef.current || deleteCorrection.isPending) return;
    submittingRef.current = true;
    deleteCorrection.mutate(detailed.id, {
      onSuccess: () => {
        setConfirmWithdrawOpen(false);
        onOpenChange(false);
      },
      onSettled: () => {
        submittingRef.current = false;
      },
    });
  };

  const decide = (decision: "APPROVED" | "REJECTED" | "NEEDS_MORE_INFO") => {
    if (submittingRef.current || reviewCorrection.isPending) return;
    submittingRef.current = true;
    const parsedOt =
      requestType === "OVERTIME" &&
      decision === "APPROVED" &&
      approvedOvertimeMinutes.trim() !== ""
        ? Number(approvedOvertimeMinutes)
        : undefined;
    reviewCorrection.mutate(
      {
        id: detailed.id,
        decision,
        note: reviewNote.trim() || undefined,
        ...(typeof parsedOt === "number" &&
        Number.isInteger(parsedOt) &&
        parsedOt >= 0 &&
        parsedOt <= 1440
          ? { overtimeApprovedMinutes: parsedOt }
          : {}),
      },
      {
        onSuccess: () => onOpenChange(false),
        onError: () => {
          submittingRef.current = false;
        },
      },
    );
  };

  const scheduleSummary = detailed.workSchedule
    ? `${detailed.workSchedule.name} (${detailed.workSchedule.startTime}–${detailed.workSchedule.endTime}${
        detailed.workSchedule.secondStartTime &&
        detailed.workSchedule.secondEndTime
          ? ` · ${detailed.workSchedule.secondStartTime}–${detailed.workSchedule.secondEndTime}`
          : ""
      })`
    : "—";

  const shift1In = formatVnTime(detailed.proposedCheckIn, { seconds: false });
  const shift1Out = formatVnTime(detailed.proposedCheckOut, { seconds: false });
  const shift2In = formatVnTime(detailed.proposedCheckIn2, { seconds: false });
  const shift2Out = formatVnTime(detailed.proposedCheckOut2, {
    seconds: false,
  });

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[90dvh] max-w-4xl overflow-y-auto p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle>Chi tiết đơn duyệt công</DialogTitle>
                <Badge tone="neutral">
                  {CORRECTION_REQUEST_TYPE_LABEL[requestType] ?? requestType}
                </Badge>
              </div>
              <DialogDescription className="sr-only">
                Xem chi tiết, chỉnh sửa, rút đơn hoặc phê duyệt đơn xin duyệt
                công.
              </DialogDescription>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Đóng"
              onClick={() => onOpenChange(false)}
            >
              <X />
            </Button>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(16rem,1fr)]">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas/50 p-4">
                <div>
                  <p className="font-semibold">
                    {detailed.employee?.fullName ?? "Nhân viên"}
                  </p>
                  <p className="text-sm text-ink-muted">
                    Ngày {formatVnDate(detailed.workDate)}
                    {detailed.employee?.employeeNo
                      ? ` · ${detailed.employee.employeeNo}`
                      : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={detailed.status} />
                  {detailed.attendanceId && canViewDailyTimesheet ? (
                    <Button
                      asChild
                      type="button"
                      size="sm"
                      variant="secondary"
                    >
                      <Link
                        href={`/dashboard/bang-cong?view=daily&attendanceId=${encodeURIComponent(detailed.attendanceId)}`}
                        onClick={() => onOpenChange(false)}
                      >
                        Xem chấm công
                        <ArrowUpRight className="size-3.5" aria-hidden="true" />
                      </Link>
                    </Button>
                  ) : null}
                </div>
              </div>

              <section className="space-y-3 rounded-xl border border-border p-4">
                <div className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <p className="text-xs text-ink-muted">Ca làm</p>
                    <p className="mt-0.5 font-medium">{scheduleSummary}</p>
                  </div>
                  <div>
                    <p className="text-xs text-ink-muted">
                      {detailed.secondBranch ? "Chi nhánh ca 1" : "Chi nhánh"}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-medium">
                      <span>{detailed.branch?.name ?? "—"}</span>
                      {isBranch1Cover ? (
                        <Badge tone="cyan">Làm hộ</Badge>
                      ) : null}
                    </div>
                  </div>
                  {detailed.secondBranch ? (
                    <div className="sm:col-span-2">
                      <p className="text-xs text-ink-muted">Chi nhánh ca 2</p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-medium">
                        <span>{detailed.secondBranch.name}</span>
                        {isBranch2Cover ? (
                          <Badge tone="cyan">Làm hộ</Badge>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>

                <div className="grid gap-3 border-t border-border pt-3 text-sm sm:grid-cols-2">
                  <div className="rounded-lg bg-canvas/50 p-3">
                    <p className="text-xs font-medium text-ink-muted">
                      Ca 1 đề xuất
                    </p>
                    <p className="mt-1 font-medium tabular-nums">
                      {shift1In || shift1Out
                        ? `Vào ${shift1In || "—"} · Ra ${shift1Out || "—"}`
                        : "—"}
                    </p>
                  </div>
                  <div className="rounded-lg bg-canvas/50 p-3">
                    <p className="text-xs font-medium text-ink-muted">
                      Ca 2 đề xuất
                    </p>
                    <p className="mt-1 font-medium tabular-nums">
                      {shift2In || shift2Out
                        ? `Vào ${shift2In || "—"} · Ra ${shift2Out || "—"}`
                        : "—"}
                    </p>
                  </div>
                </div>

                {detailed.overtimeMinutes !== null &&
                detailed.overtimeMinutes !== undefined ? (
                  <div className="text-sm">
                    <p className="text-xs text-ink-muted">Làm thêm giờ (OT)</p>
                    <p className="mt-0.5 font-medium tabular-nums">
                      Đề xuất: {detailed.overtimeMinutes} phút
                      {detailed.overtimeApprovedMinutes !== null &&
                      detailed.overtimeApprovedMinutes !== undefined
                        ? ` · Đã duyệt: ${detailed.overtimeApprovedMinutes} phút`
                        : ""}
                    </p>
                  </div>
                ) : null}

                <div>
                  <p className="text-sm font-medium">Lý do</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-ink-muted">
                    {detailed.reason}
                  </p>
                </div>

                {detailed.reviewNote ? (
                  <div className="rounded-lg border border-amber-200/80 bg-amber-50/50 p-3">
                    <p className="text-sm font-medium text-amber-950">
                      Phản hồi quản lý
                      {detailed.reviewedBy?.fullName
                        ? ` · ${detailed.reviewedBy.fullName}`
                        : ""}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-amber-900">
                      {detailed.reviewNote}
                    </p>
                    {detailed.reviewedAt ? (
                      <p className="mt-1 text-xs text-amber-800/80">
                        {formatVnDateTime(detailed.reviewedAt, "medium")}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {existingPhotos.length > 0 ? (
                  <div>
                    <p className="text-sm font-medium">
                      Ảnh minh chứng ({existingPhotos.length})
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      {existingPhotos.map((photo, index) => (
                        <a
                          key={`${photo.slice(-24)}-${index}`}
                          href={photo}
                          target="_blank"
                          rel="noreferrer"
                          className="block overflow-hidden rounded-lg border border-border"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={photo}
                            alt={`Ảnh minh chứng ${index + 1}`}
                            className="aspect-square w-full object-cover"
                          />
                        </a>
                      ))}
                    </div>
                  </div>
                ) : null}
              </section>

              {canEdit || canWithdraw ? (
                <section className="rounded-xl border border-border p-4">
                  {!editing ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {canEdit ? (
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => setEditing(true)}
                        >
                          <Pencil className="size-4" /> Sửa
                        </Button>
                      ) : null}
                      {canWithdraw ? (
                        <Button
                          type="button"
                          variant="danger"
                          disabled={deleteCorrection.isPending}
                          onClick={() => setConfirmWithdrawOpen(true)}
                        >
                          <Trash2 className="size-4" /> Rút đơn
                        </Button>
                      ) : null}
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <Label htmlFor="cr-edit-schedule">Ca làm</Label>
                          <Select
                            id="cr-edit-schedule"
                            className="mt-1 min-h-11"
                            value={workScheduleId}
                            onChange={(event) => {
                              const nextId = event.target.value;
                              setWorkScheduleId(nextId);
                              const matched = schedules?.find(
                                (item) => item.id === nextId,
                              );
                              if (
                                matched?.secondStartTime &&
                                matched?.secondEndTime
                              ) {
                                setShowShift2(true);
                              }
                            }}
                          >
                            <option value="">— Không chọn —</option>
                            {(schedules ?? []).map((schedule) => (
                              <option key={schedule.id} value={schedule.id}>
                                {schedule.name} · {schedule.startTime}–
                                {schedule.endTime}
                                {schedule.secondStartTime &&
                                schedule.secondEndTime
                                  ? ` · ${schedule.secondStartTime}–${schedule.secondEndTime}`
                                  : ""}
                              </option>
                            ))}
                          </Select>
                        </div>

                        <div>
                          <Label htmlFor="cr-edit-branch1">
                            {showShift2 ? "Chi nhánh ca 1" : "Chi nhánh"}
                          </Label>
                          <Select
                            id="cr-edit-branch1"
                            className="mt-1 min-h-11"
                            value={branchId}
                            onChange={(event) => {
                              setBranchId(event.target.value);
                            }}
                          >
                            <option value="">— Không chọn —</option>
                            {(branches ?? []).map((branch) => (
                              <option key={branch.id} value={branch.id}>
                                {branch.name}
                              </option>
                            ))}
                          </Select>
                        </div>
                      </div>

                      <div className="space-y-3 rounded-xl border border-border bg-canvas/30 p-3.5">
                        <p className="text-sm font-medium text-ink">Ca 1</p>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <Label htmlFor="cr-edit-in1">Giờ vào 1</Label>
                            <TimeInput
                              id="cr-edit-in1"
                              aria-label="Giờ vào 1"
                              showSeconds={false}
                              className="mt-1 h-11"
                              value={checkIn1}
                              onChange={setCheckIn1}
                            />
                          </div>
                          <div>
                            <Label htmlFor="cr-edit-out1">Giờ ra 1</Label>
                            <TimeInput
                              id="cr-edit-out1"
                              aria-label="Giờ ra 1"
                              showSeconds={false}
                              className="mt-1 h-11"
                              value={checkOut1}
                              onChange={setCheckOut1}
                            />
                          </div>
                        </div>
                      </div>

                      {showShift2 ? (
                        <div className="space-y-3 rounded-xl border border-dashed border-border bg-canvas/20 p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-medium text-ink">
                              Ca 2 (tùy chọn)
                            </p>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-8 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                              onClick={() => {
                                setShowShift2(false);
                                setSecondBranchId("");
                                setCheckIn2("");
                                setCheckOut2("");
                              }}
                            >
                              <Trash2 className="size-3.5" /> Xóa ca 2
                            </Button>
                          </div>
                          <div>
                            <Label htmlFor="cr-edit-branch2">
                              Chi nhánh ca 2
                            </Label>
                            <Select
                              id="cr-edit-branch2"
                              className="mt-1 min-h-11"
                              value={secondBranchId}
                              onChange={(event) =>
                                setSecondBranchId(event.target.value)
                              }
                            >
                              <option value="">Cùng chi nhánh ca 1</option>
                              {(branches ?? []).map((branch) => (
                                <option key={branch.id} value={branch.id}>
                                  {branch.name}
                                </option>
                              ))}
                            </Select>
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                              <Label htmlFor="cr-edit-in2">Giờ vào 2</Label>
                              <TimeInput
                                id="cr-edit-in2"
                                aria-label="Giờ vào 2"
                                showSeconds={false}
                                className="mt-1 h-11"
                                value={checkIn2}
                                onChange={setCheckIn2}
                              />
                            </div>
                            <div>
                              <Label htmlFor="cr-edit-out2">Giờ ra 2</Label>
                              <TimeInput
                                id="cr-edit-out2"
                                aria-label="Giờ ra 2"
                                showSeconds={false}
                                className="mt-1 h-11"
                                value={checkOut2}
                                onChange={setCheckOut2}
                              />
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => setShowShift2(true)}
                          >
                            <Plus className="size-4" /> Thêm ca 2
                          </Button>
                        </div>
                      )}

                      {requestType === "OVERTIME" ? (
                        <div>
                          <Label htmlFor="cr-edit-ot">Số phút làm thêm</Label>
                          <Input
                            id="cr-edit-ot"
                            className="mt-1 min-h-11"
                            type="number"
                            min={1}
                            max={1440}
                            value={overtimeMinutes}
                            onChange={(event) =>
                              setOvertimeMinutes(event.target.value)
                            }
                          />
                        </div>
                      ) : null}

                      {editTimeError ? (
                        <p className="text-xs text-rose-600">{editTimeError}</p>
                      ) : null}

                      <div>
                        <Label htmlFor="cr-edit-reason">Lý do *</Label>
                        <Textarea
                          id="cr-edit-reason"
                          className="mt-1 min-h-24"
                          minLength={5}
                          maxLength={1000}
                          value={reason}
                          onChange={(event) => setReason(event.target.value)}
                        />
                      </div>

                      <div className="space-y-2">
                        <Label>
                          Ảnh minh chứng ({totalEditPhotoCount}/5)
                        </Label>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            asChild
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={totalEditPhotoCount >= 5}
                          >
                            <label className="cursor-pointer">
                              <Camera className="size-4" /> Chụp ảnh
                              <input
                                type="file"
                                accept="image/*"
                                capture="environment"
                                className="sr-only"
                                disabled={totalEditPhotoCount >= 5}
                                onChange={(event) => {
                                  const files = event.target.files;
                                  event.target.value = "";
                                  void addEditPhotos(files);
                                }}
                              />
                            </label>
                          </Button>
                          <Button
                            asChild
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={totalEditPhotoCount >= 5}
                          >
                            <label className="cursor-pointer">
                              <ImagePlus className="size-4" /> Chọn ảnh
                              <input
                                type="file"
                                accept="image/*"
                                multiple
                                className="sr-only"
                                disabled={totalEditPhotoCount >= 5}
                                onChange={(event) => {
                                  const files = event.target.files;
                                  event.target.value = "";
                                  void addEditPhotos(files);
                                }}
                              />
                            </label>
                          </Button>
                        </div>

                        {keptExistingPhotos.length > 0 ||
                        newPhotos.length > 0 ? (
                          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                            {keptExistingPhotos.map(({ url, index }) => (
                              <div
                                key={`existing-${index}`}
                                className="relative overflow-hidden rounded-lg border border-border"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={url}
                                  alt={`Ảnh hiện có ${index + 1}`}
                                  className="aspect-square w-full object-cover"
                                />
                                <button
                                  type="button"
                                  aria-label={`Xóa ảnh hiện có ${index + 1}`}
                                  className="absolute right-1 top-1 rounded bg-ink/75 px-1.5 py-0.5 text-xs text-white"
                                  onClick={() =>
                                    setRemovedPhotoIndexes((current) =>
                                      current.includes(index)
                                        ? current
                                        : [...current, index],
                                    )
                                  }
                                >
                                  ×
                                </button>
                              </div>
                            ))}
                            {newPhotos.map((photo, index) => (
                              <div
                                key={`new-${index}-${photo.slice(-12)}`}
                                className="relative overflow-hidden rounded-lg border border-accent-purple/40"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={photo}
                                  alt={`Ảnh mới ${index + 1}`}
                                  className="aspect-square w-full object-cover"
                                />
                                <button
                                  type="button"
                                  aria-label={`Xóa ảnh mới ${index + 1}`}
                                  className="absolute right-1 top-1 rounded bg-ink/75 px-1.5 py-0.5 text-xs text-white"
                                  onClick={() =>
                                    setNewPhotos((current) =>
                                      current.filter((_, i) => i !== index),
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
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            setEditing(false);
                            setRemovedPhotoIndexes([]);
                            setNewPhotos([]);
                          }}
                        >
                          Hủy
                        </Button>
                        <Button
                          type="button"
                          disabled={!canSaveEdit}
                          onClick={saveEdit}
                        >
                          {updateCorrection.isPending ? "Đang lưu…" : "Lưu"}
                        </Button>
                      </div>
                    </div>
                  )}
                </section>
              ) : null}

              {canProcess ? (
                <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/70 p-4">
                  {requestType === "OVERTIME" ? (
                    <div>
                      <Label
                        htmlFor="cr-review-ot"
                        className="text-amber-950"
                      >
                        Phút OT duyệt (tùy chọn)
                      </Label>
                      <Input
                        id="cr-review-ot"
                        className="mt-1 min-h-11 bg-white"
                        type="number"
                        min={0}
                        max={1440}
                        value={approvedOvertimeMinutes}
                        onChange={(event) =>
                          setApprovedOvertimeMinutes(event.target.value)
                        }
                      />
                    </div>
                  ) : null}
                  <label className="block text-sm font-medium text-amber-950">
                    Ghi chú phê duyệt
                    <Textarea
                      className="mt-1 min-h-20 bg-white"
                      maxLength={1000}
                      value={reviewNote}
                      onChange={(event) => setReviewNote(event.target.value)}
                    />
                  </label>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      type="button"
                      variant="danger"
                      className="min-h-11"
                      disabled={reviewCorrection.isPending}
                      onClick={() => decide("REJECTED")}
                    >
                      Từ chối
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-11"
                      disabled={
                        reviewCorrection.isPending || !reviewNote.trim()
                      }
                      onClick={() => decide("NEEDS_MORE_INFO")}
                    >
                      Cần bổ sung
                    </Button>
                    <Button
                      type="button"
                      className="min-h-11"
                      disabled={reviewCorrection.isPending}
                      onClick={() => decide("APPROVED")}
                    >
                      Duyệt
                    </Button>
                  </div>
                </section>
              ) : null}
            </div>

            <section className="rounded-xl border border-border p-4">
              <h3 className="mb-3 font-medium">Lịch sử thao tác</h3>
              {history.length ? (
                <ol className="space-y-3">
                  {history.map((entry) => (
                    <li
                      key={entry.id}
                      className="border-l-2 border-border pl-3"
                    >
                      <p className="text-sm font-medium">
                        {CORRECTION_HISTORY_LABEL[entry.action] ?? entry.action}
                      </p>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        {entry.actorName || "Hệ thống"} ·{" "}
                        {formatVnDateTime(entry.createdAt, "medium")}
                      </p>
                      {entry.note ? (
                        <p className="mt-0.5 text-xs text-ink-muted">
                          {entry.note}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-ink-muted">
                  Tạo lúc {formatVnDateTime(detailed.createdAt, "medium")}
                </p>
              )}
            </section>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmWithdrawOpen} onOpenChange={setConfirmWithdrawOpen}>
        <DialogContent className="max-w-md p-6">
          <DialogTitle>Rút đơn duyệt công</DialogTitle>
          <DialogDescription className="mt-2 text-sm text-ink-muted">
            Bạn có chắc muốn rút đơn ngày {formatVnDate(detailed.workDate)}?
            Thao tác này không thể hoàn tác.
          </DialogDescription>
          <div className="mt-6 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={deleteCorrection.isPending}
              onClick={() => setConfirmWithdrawOpen(false)}
            >
              Hủy
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={deleteCorrection.isPending}
              onClick={handleWithdraw}
            >
              {deleteCorrection.isPending ? "Đang rút…" : "Rút đơn"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function CreateCorrectionDialog({
  open,
  onOpenChange,
  defaultWorkDate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultWorkDate?: string;
}) {
  const [workDate, setWorkDate] = useState(defaultWorkDate ?? vnTodayIso());
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [reason, setReason] = useState("");
  const [evidencePhotos, setEvidencePhotos] = useState<string[]>([]);
  const createCorrection = useCreateAttendanceCorrection();
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!open) {
      submittingRef.current = false;
      return;
    }
    submittingRef.current = false;
    setWorkDate(defaultWorkDate ?? vnTodayIso());
    setCheckIn("");
    setCheckOut("");
    setReason("");
    setEvidencePhotos([]);
  }, [defaultWorkDate, open]);

  const invalid =
    createCorrection.isPending ||
    !workDate ||
    (!isCompleteTime(checkIn) && !isCompleteTime(checkOut)) ||
    reason.trim().length < 5;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg p-6">
        <div className="flex items-center justify-between gap-4">
          <DialogTitle>Đề nghị bù công</DialogTitle>
          <DialogDescription className="sr-only">
            Gửi đề nghị bù công cho ngày chấm công bị thiếu lượt.
          </DialogDescription>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Đóng"
            onClick={() => onOpenChange(false)}
          >
            <X />
          </Button>
        </div>
        <form
          className="mt-4 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (submittingRef.current || invalid) return;
            submittingRef.current = true;
            createCorrection.mutate(
              {
                requestType: ATTENDANCE_CORRECTION_TYPES[0],
                workDate,
                ...(isCompleteTime(checkIn)
                  ? {
                      proposedCheckIn: vnIsoFromWorkDateAndTime(
                        workDate,
                        checkIn,
                      ),
                    }
                  : {}),
                ...(isCompleteTime(checkOut)
                  ? {
                      proposedCheckOut: vnIsoFromWorkDateAndTime(
                        workDate,
                        checkOut,
                      ),
                    }
                  : {}),
                reason: reason.trim(),
                ...(evidencePhotos.length ? { evidencePhotos } : {}),
              },
              {
                onSuccess: () => onOpenChange(false),
                onError: () => {
                  submittingRef.current = false;
                },
              },
            );
          }}
        >
          <label className="block text-sm font-medium">
            Ngày chấm công
            <Input
              className="mt-1 min-h-11"
              type="date"
              required
              max={vnTodayIso()}
              value={workDate}
              onChange={(event) => setWorkDate(event.target.value)}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="cc-in1">Giờ vào</Label>
              <TimeInput
                id="cc-in1"
                aria-label="Giờ vào"
                showSeconds={false}
                className="mt-1 h-11"
                value={checkIn}
                onChange={setCheckIn}
              />
            </div>
            <div>
              <Label htmlFor="cc-out1">Giờ ra</Label>
              <TimeInput
                id="cc-out1"
                aria-label="Giờ ra"
                showSeconds={false}
                className="mt-1 h-11"
                value={checkOut}
                onChange={setCheckOut}
              />
            </div>
          </div>
          <label className="block text-sm font-medium">
            Lý do
            <Textarea
              className="mt-1 min-h-24"
              minLength={5}
              maxLength={1000}
              required
              placeholder="Quên chấm vào hoặc chấm ra"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <div className="space-y-2">
            <Label>Ảnh minh chứng (tùy chọn, tối đa 5 ảnh)</Label>
            <Button
              asChild
              type="button"
              variant="secondary"
              size="sm"
              disabled={evidencePhotos.length >= 5}
            >
              <label className="cursor-pointer">
                <ImagePlus className="size-4" /> Chọn ảnh
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  disabled={evidencePhotos.length >= 5}
                  onChange={async (event) => {
                    const files = Array.from(event.target.files ?? [])
                      .filter((f) => f.type.startsWith("image/"))
                      .slice(0, 5 - evidencePhotos.length);
                    event.target.value = "";
                    if (!files.length) return;
                    try {
                      const compressed = await Promise.all(
                        files.map(readSinglePhoto),
                      );
                      setEvidencePhotos((current) =>
                        [...current, ...compressed].slice(0, 5),
                      );
                    } catch {
                      toast.error("Không thể đọc ảnh minh chứng.");
                    }
                  }}
                />
              </label>
            </Button>
          </div>
          {evidencePhotos.length > 0 ? (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {evidencePhotos.map((photo, index) => (
                <div
                  key={`${photo.slice(-12)}-${index}`}
                  className="relative overflow-hidden rounded-lg border border-border"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo}
                    alt={`Ảnh minh chứng ${index + 1}`}
                    className="aspect-square w-full object-cover"
                  />
                  <button
                    type="button"
                    aria-label={`Xóa ảnh ${index + 1}`}
                    className="absolute right-1 top-1 rounded bg-ink/75 px-1.5 py-0.5 text-xs text-white"
                    onClick={() =>
                      setEvidencePhotos((current) =>
                        current.filter((_, i) => i !== index),
                      )
                    }
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
            >
              Hủy
            </Button>
            <Button type="submit" disabled={invalid}>
              {createCorrection.isPending ? "Đang gửi…" : "Gửi phiếu"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
