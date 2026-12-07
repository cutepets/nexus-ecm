"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  ATTENDANCE_CORRECTION_TYPES,
  type AttendanceCorrectionType,
  type UpdateWorkApprovalRequestInput,
  type UpdateWorkApprovalRequestResponse,
} from "@nexus/shared";
import { unifiedItemToCorrectionRequest } from "@/features/approvals/unified-approvals-adapter";
import {
  canManagerEditWorkApproval,
  extractActualPunchTimes,
  formatActualShiftHint,
  formatHistoryChangeLine,
  useUpdateWorkApprovalRequest,
  type WorkApprovalEditHistoryMeta,
} from "@/features/approvals/work-approval-edit-api";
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
import {
  EvidencePhotoAddButton,
  EvidencePhotoGrid,
} from "@/components/shared/evidence-photo-grid";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  type AttendanceCorrectionRequest,
  useAttendanceBranchOptions,
  useAttendanceCorrectionDetail,
  useAttendanceDetail,
  useAttendanceHistory,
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

export function CorrectionRequestDialog({
  open,
  onOpenChange,
  request,
  onUpdated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: AttendanceCorrectionRequest | null;
  onUpdated?: (updated: UpdateWorkApprovalRequestResponse) => void;
}) {
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const user = useAuthStore((s) => s.user);
  const employeeId = user?.employeeId;
  const canReview = hasPermission("attendance:review");
  const canCreate = hasPermission("attendance:create");
  const canReadAttendance = hasPermission("attendance:read");
  const canViewDailyTimesheet =
    hasPermission("attendance:update") ||
    canReview ||
    (hasPermission("timesheet:read") && hasPermission("attendance:read"));

  const detailQuery = useAttendanceCorrectionDetail(
    request?.id ?? "",
    Boolean(open && request?.id),
  );
  const [liveCorrection, setLiveCorrection] = useState<{
    record: AttendanceCorrectionRequest;
    updatedAt: number;
  } | null>(null);
  const [managerEditing, setManagerEditing] = useState(false);
  const [editWorkDate, setEditWorkDate] = useState("");
  const [editNote, setEditNote] = useState("");

  const detailFresh = Boolean(
    liveCorrection &&
      detailQuery.data &&
      detailQuery.data.id === liveCorrection.record.id &&
      detailQuery.dataUpdatedAt >= liveCorrection.updatedAt,
  );
  const detailed = liveCorrection
    ? detailFresh
      ? detailQuery.data!
      : liveCorrection.record
    : (detailQuery.data ?? request);

  const ownerEmployeeId = detailed?.employee?.id ?? detailed?.employeeId;
  const isOwner = Boolean(
    detailed && employeeId && ownerEmployeeId === employeeId,
  );
  const isEditableStatus = Boolean(
    detailed && ["PENDING", "NEEDS_MORE_INFO"].includes(detailed.status),
  );
  const canManagerEdit = Boolean(
    detailed &&
      canManagerEditWorkApproval(user, "CORRECTION", detailed.status),
  );
  const canEdit = Boolean(
    isOwner && canCreate && isEditableStatus && !canManagerEdit,
  );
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
  const [compressingPhotos, setCompressingPhotos] = useState(false);
  const [reviewNote, setReviewNote] = useState("");
  const [approvedOvertimeMinutes, setApprovedOvertimeMinutes] = useState("");

  const { data: schedules } = useManualAttendanceWorkSchedules(
    open && (editing || managerEditing),
  );
  const { data: branches } = useAttendanceBranchOptions(
    open && (editing || managerEditing),
  );

  const updateCorrection = useUpdateAttendanceCorrection();
  const updateWorkApproval = useUpdateWorkApprovalRequest();
  const deleteCorrection = useDeleteAttendanceCorrection();
  const reviewCorrection = useReviewAttendanceCorrection();
  const submittingRef = useRef(false);
  const editedTimeFieldsRef = useRef({
    in1: false,
    out1: false,
    in2: false,
    out2: false,
  });

  const originalCorrectionDate = detailed ? detailed.workDate.slice(0, 10) : "";
  const activePunchDate = managerEditing
    ? editWorkDate || originalCorrectionDate
    : originalCorrectionDate;
  const isDifferentPunchDate = Boolean(
    activePunchDate &&
      originalCorrectionDate &&
      activePunchDate !== originalCorrectionDate,
  );
  const linkedAttendanceDetailQuery = useAttendanceDetail(
    open &&
      (managerEditing || editing) &&
      canReadAttendance &&
      !isDifferentPunchDate &&
      detailed?.attendanceId
      ? detailed.attendanceId
      : "",
  );
  const dayAttendanceQuery = useAttendanceHistory(
    {
      employeeId: ownerEmployeeId || undefined,
      from: activePunchDate || undefined,
      to: activePunchDate || undefined,
    },
    Boolean(
      open &&
        (managerEditing || editing) &&
        canReadAttendance &&
        ownerEmployeeId &&
        activePunchDate &&
        (isDifferentPunchDate || !detailed?.attendanceId),
    ),
  );
  const matchedActualRecord = useMemo(() => {
    if (!isDifferentPunchDate && linkedAttendanceDetailQuery.data) {
      return linkedAttendanceDetailQuery.data;
    }
    if (!ownerEmployeeId) return null;
    return (
      (dayAttendanceQuery.data ?? []).find(
        (record) =>
          record.employee.id === ownerEmployeeId &&
          !record.isScheduledPlaceholder &&
          !record.id.startsWith("scheduled:"),
      ) ?? null
    );
  }, [
    dayAttendanceQuery.data,
    isDifferentPunchDate,
    linkedAttendanceDetailQuery.data,
    ownerEmployeeId,
  ]);
  const actualTimes = useMemo(
    () => extractActualPunchTimes(matchedActualRecord),
    [matchedActualRecord],
  );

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
    if (!open) {
      setLiveCorrection(null);
      setManagerEditing(false);
      setEditNote("");
      return;
    }
    setLiveCorrection((current) => {
      if (!current) return null;
      if (request && request.id === current.record.id) return current;
      return null;
    });
  }, [open, request]);

  useEffect(() => {
    if (!open || !detailed) {
      submittingRef.current = false;
      setConfirmWithdrawOpen(false);
      return;
    }
    submittingRef.current = false;
    setEditing(false);
    setManagerEditing(false);
    setEditNote("");
    setConfirmWithdrawOpen(false);
    setEditWorkDate(detailed.workDate.slice(0, 10));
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
    setCompressingPhotos(false);
    setReviewNote("");
    setApprovedOvertimeMinutes(
      detailed.overtimeMinutes ? String(detailed.overtimeMinutes) : "",
    );
    editedTimeFieldsRef.current = {
      in1: false,
      out1: false,
      in2: false,
      out2: false,
    };
  }, [detailed, open]);

  useEffect(() => {
    if (!open || (!managerEditing && !editing) || !detailed) return;
    if (
      (!isDifferentPunchDate &&
        detailed.attendanceId &&
        linkedAttendanceDetailQuery.isLoading) ||
      ((isDifferentPunchDate || !detailed.attendanceId) &&
        dayAttendanceQuery.isLoading)
    ) {
      return;
    }

    const savedIn1 = isDifferentPunchDate
      ? ""
      : formatVnTime(detailed.proposedCheckIn, { seconds: false });
    const savedOut1 = isDifferentPunchDate
      ? ""
      : formatVnTime(detailed.proposedCheckOut, { seconds: false });
    const savedIn2 = isDifferentPunchDate
      ? ""
      : formatVnTime(detailed.proposedCheckIn2, { seconds: false });
    const savedOut2 = isDifferentPunchDate
      ? ""
      : formatVnTime(detailed.proposedCheckOut2, { seconds: false });

    if (!editedTimeFieldsRef.current.in1) {
      setCheckIn1(savedIn1 || actualTimes.in1);
    }
    if (!editedTimeFieldsRef.current.out1) {
      setCheckOut1(savedOut1 || actualTimes.out1);
    }
    if (!editedTimeFieldsRef.current.in2) {
      setCheckIn2(savedIn2 || actualTimes.in2);
    }
    if (!editedTimeFieldsRef.current.out2) {
      setCheckOut2(savedOut2 || actualTimes.out2);
    }
    if (
      !editedTimeFieldsRef.current.in2 &&
      !editedTimeFieldsRef.current.out2 &&
      (savedIn2 || savedOut2 || actualTimes.hasShift2)
    ) {
      setShowShift2(true);
    }
  }, [
    actualTimes.hasShift2,
    actualTimes.in1,
    actualTimes.in2,
    actualTimes.out1,
    actualTimes.out2,
    dayAttendanceQuery.isLoading,
    detailed,
    editing,
    isDifferentPunchDate,
    linkedAttendanceDetailQuery.isLoading,
    managerEditing,
    open,
  ]);

  const editTimeError = useMemo(() => {
    if (!editing && !managerEditing) return "";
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
  }, [checkIn1, checkIn2, checkOut1, checkOut2, editing, managerEditing, showShift2]);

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
    if (updateCorrection.isPending || compressingPhotos || Boolean(editTimeError))
      return false;
    if (totalEditPhotoCount < 1 || totalEditPhotoCount > 5) return false;
    if (reason.trim().length < 5 || reason.trim().length > 1000) return false;
    if (requestType === "MISSED_PUNCH") {
      if (!isCompleteTime(checkIn1) || !isCompleteTime(checkOut1)) return false;
      if (showShift2 && (!isCompleteTime(checkIn2) || !isCompleteTime(checkOut2)))
        return false;
      return true;
    }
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

  const canSaveManagerEdit =
    Boolean(editWorkDate) &&
    !editTimeError &&
    !updateWorkApproval.isPending &&
    reason.trim().length >= 5 &&
    reason.trim().length <= 1000 &&
    (requestType !== "OVERTIME" ||
      overtimeMinutes.trim() === "" ||
      (Number.isInteger(Number(overtimeMinutes)) &&
        Number(overtimeMinutes) >= 0 &&
        Number(overtimeMinutes) <= 1440));

  const openManagerEdit = () => {
    editedTimeFieldsRef.current = {
      in1: false,
      out1: false,
      in2: false,
      out2: false,
    };
    const nextIn1 =
      formatVnTime(detailed.proposedCheckIn, { seconds: false }) ||
      actualTimes.in1;
    const nextOut1 =
      formatVnTime(detailed.proposedCheckOut, { seconds: false }) ||
      actualTimes.out1;
    const nextIn2 =
      formatVnTime(detailed.proposedCheckIn2, { seconds: false }) ||
      actualTimes.in2;
    const nextOut2 =
      formatVnTime(detailed.proposedCheckOut2, { seconds: false }) ||
      actualTimes.out2;
    setEditNote("");
    setEditWorkDate(detailed.workDate.slice(0, 10));
    setWorkScheduleId(detailed.workScheduleId ?? detailed.workSchedule?.id ?? "");
    setBranchId(detailed.branchId ?? detailed.branch?.id ?? "");
    setSecondBranchId(detailed.secondBranchId ?? detailed.secondBranch?.id ?? "");
    setShowShift2(
      Boolean(
        nextIn2 ||
          nextOut2 ||
          detailed.secondBranchId ||
          detailed.secondBranch?.id ||
          (detailed.workSchedule?.secondStartTime &&
            detailed.workSchedule?.secondEndTime),
      ),
    );
    setCheckIn1(nextIn1);
    setCheckOut1(nextOut1);
    setCheckIn2(nextIn2);
    setCheckOut2(nextOut2);
    setOvertimeMinutes(
      detailed.overtimeMinutes !== null && detailed.overtimeMinutes !== undefined
        ? String(detailed.overtimeMinutes)
        : "",
    );
    setReason(detailed.reason ?? "");
    setManagerEditing(true);
  };

  const saveManagerEdit = () => {
    if (!canSaveManagerEdit || submittingRef.current) return;
    const nextIn1 = isCompleteTime(checkIn1) ? checkIn1.trim() : "";
    const nextOut1 = isCompleteTime(checkOut1) ? checkOut1.trim() : "";
    const nextIn2 = showShift2 && isCompleteTime(checkIn2) ? checkIn2.trim() : "";
    const nextOut2 = showShift2 && isCompleteTime(checkOut2) ? checkOut2.trim() : "";
    const nextOt =
      overtimeMinutes.trim() !== "" && !Number.isNaN(Number(overtimeMinutes))
        ? Number(overtimeMinutes)
        : null;
    const anyTimeEdited =
      editedTimeFieldsRef.current.in1 ||
      editedTimeFieldsRef.current.out1 ||
      editedTimeFieldsRef.current.in2 ||
      editedTimeFieldsRef.current.out2;
    const prevHadProposedTimes = Boolean(
      detailed.proposedCheckIn ||
        detailed.proposedCheckOut ||
        detailed.proposedCheckIn2 ||
        detailed.proposedCheckOut2,
    );
    const shouldIncludeProposedTimes =
      anyTimeEdited ||
      prevHadProposedTimes ||
      ["MISSED_PUNCH", "LATE_ARRIVAL", "EARLY_LEAVE"].includes(requestType) ||
      (showShift2 && Boolean(nextIn2 || nextOut2) && !actualTimes.hasShift2);

    const payload: UpdateWorkApprovalRequestInput = {
      requestType,
      workDate: editWorkDate,
      workScheduleId: workScheduleId || null,
      branchId: branchId || null,
      secondBranchId: showShift2 && secondBranchId ? secondBranchId : null,
      ...(shouldIncludeProposedTimes
        ? {
            proposedCheckIn: nextIn1
              ? (vnIsoFromWorkDateAndTime(editWorkDate, nextIn1) ?? null)
              : null,
            proposedCheckOut: nextOut1
              ? (vnIsoFromWorkDateAndTime(editWorkDate, nextOut1) ?? null)
              : null,
            proposedCheckIn2: nextIn2
              ? (vnIsoFromWorkDateAndTime(editWorkDate, nextIn2) ?? null)
              : null,
            proposedCheckOut2: nextOut2
              ? (vnIsoFromWorkDateAndTime(editWorkDate, nextOut2) ?? null)
              : null,
          }
        : {}),
      overtimeMinutes: nextOt,
      reason: reason.trim(),
      editNote: editNote.trim() || null,
    };

    submittingRef.current = true;
    updateWorkApproval.mutate(
      {
        source: "CORRECTION",
        id: detailed.id,
        payload,
      },
      {
        onSuccess: (updated) => {
          setLiveCorrection({
            record: unifiedItemToCorrectionRequest(updated),
            updatedAt: Date.now(),
          });
          onUpdated?.(updated);
          setManagerEditing(false);
          setEditNote("");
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
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">
                    Nội dung đơn {CORRECTION_REQUEST_TYPE_LABEL[requestType]?.toLocaleLowerCase("vi-VN") ?? "duyệt công"}
                  </h3>
                  {canManagerEdit && !managerEditing ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={openManagerEdit}
                    >
                      <Pencil className="size-3.5" /> Sửa đơn
                    </Button>
                  ) : null}
                </div>

                {managerEditing ? (
                  <div className="space-y-3 border-t border-border pt-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="cr-mgr-date">Ngày làm việc</Label>
                        <Input
                          id="cr-mgr-date"
                          type="date"
                          className="mt-1 min-h-11"
                          value={editWorkDate}
                          onChange={(event) => {
                            editedTimeFieldsRef.current = {
                              in1: false,
                              out1: false,
                              in2: false,
                              out2: false,
                            };
                            setEditWorkDate(event.target.value);
                          }}
                        />
                      </div>
                      <div>
                        <Label htmlFor="cr-mgr-schedule">Ca làm</Label>
                        <Select
                          id="cr-mgr-schedule"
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
                          {detailed.workSchedule &&
                          !(schedules ?? []).some(
                            (s) => s.id === detailed.workSchedule!.id,
                          ) ? (
                            <option value={detailed.workSchedule.id}>
                              {detailed.workSchedule.name} ·{" "}
                              {detailed.workSchedule.startTime}–
                              {detailed.workSchedule.endTime}
                            </option>
                          ) : null}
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
                    </div>

                    <div>
                      <Label htmlFor="cr-mgr-branch1">
                        {showShift2 ? "Chi nhánh ca 1" : "Chi nhánh"}
                      </Label>
                      <Select
                        id="cr-mgr-branch1"
                        className="mt-1 min-h-11"
                        value={branchId}
                        onChange={(event) => setBranchId(event.target.value)}
                      >
                        <option value="">— Không chọn —</option>
                        {detailed.branch &&
                        !(branches ?? []).some(
                          (b) => b.id === detailed.branch!.id,
                        ) ? (
                          <option value={detailed.branch.id}>
                            {detailed.branch.name}
                          </option>
                        ) : null}
                        {(branches ?? []).map((branch) => (
                          <option key={branch.id} value={branch.id}>
                            {branch.name}
                          </option>
                        ))}
                      </Select>
                    </div>

                    <div className="space-y-2.5 rounded-xl border border-border bg-canvas/30 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-medium text-ink-muted">
                          Giờ vào / ra Ca 1
                        </p>
                        {formatActualShiftHint(actualTimes.in1, actualTimes.out1) ? (
                          <span className="text-xs tabular-nums text-ink-muted">
                            {formatActualShiftHint(actualTimes.in1, actualTimes.out1)}
                          </span>
                        ) : null}
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <Label htmlFor="cr-mgr-in1">Giờ vào 1</Label>
                          <TimeInput
                            id="cr-mgr-in1"
                            aria-label="Giờ vào 1"
                            showSeconds={false}
                            className="mt-1 h-11"
                            value={checkIn1}
                            onChange={(val) => {
                              editedTimeFieldsRef.current.in1 = true;
                              setCheckIn1(val);
                            }}
                          />
                        </div>
                        <div>
                          <Label htmlFor="cr-mgr-out1">Giờ ra 1</Label>
                          <TimeInput
                            id="cr-mgr-out1"
                            aria-label="Giờ ra 1"
                            showSeconds={false}
                            className="mt-1 h-11"
                            value={checkOut1}
                            onChange={(val) => {
                              editedTimeFieldsRef.current.out1 = true;
                              setCheckOut1(val);
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    {showShift2 ? (
                      <div className="space-y-2.5 rounded-xl border border-dashed border-border bg-canvas/20 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-xs font-medium text-ink-muted">
                              Ca 2 (tùy chọn)
                            </p>
                            {formatActualShiftHint(actualTimes.in2, actualTimes.out2) ? (
                              <span className="text-xs tabular-nums text-ink-muted">
                                {formatActualShiftHint(actualTimes.in2, actualTimes.out2)}
                              </span>
                            ) : null}
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                            onClick={() => {
                              editedTimeFieldsRef.current.in2 = true;
                              editedTimeFieldsRef.current.out2 = true;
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
                          <Label htmlFor="cr-mgr-branch2">Chi nhánh ca 2</Label>
                          <Select
                            id="cr-mgr-branch2"
                            className="mt-1 min-h-11"
                            value={secondBranchId}
                            onChange={(event) =>
                              setSecondBranchId(event.target.value)
                            }
                          >
                            <option value="">Cùng chi nhánh ca 1</option>
                            {detailed.secondBranch &&
                            !(branches ?? []).some(
                              (b) => b.id === detailed.secondBranch!.id,
                            ) ? (
                              <option value={detailed.secondBranch.id}>
                                {detailed.secondBranch.name}
                              </option>
                            ) : null}
                            {(branches ?? []).map((branch) => (
                              <option key={branch.id} value={branch.id}>
                                {branch.name}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <Label htmlFor="cr-mgr-in2">Giờ vào 2</Label>
                            <TimeInput
                              id="cr-mgr-in2"
                              aria-label="Giờ vào 2"
                              showSeconds={false}
                              className="mt-1 h-11"
                              value={checkIn2}
                              onChange={(val) => {
                                editedTimeFieldsRef.current.in2 = true;
                                setCheckIn2(val);
                              }}
                            />
                          </div>
                          <div>
                            <Label htmlFor="cr-mgr-out2">Giờ ra 2</Label>
                            <TimeInput
                              id="cr-mgr-out2"
                              aria-label="Giờ ra 2"
                              showSeconds={false}
                              className="mt-1 h-11"
                              value={checkOut2}
                              onChange={(val) => {
                                editedTimeFieldsRef.current.out2 = true;
                                setCheckOut2(val);
                              }}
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
                          <Plus className="size-3.5" /> Thêm ca 2
                        </Button>
                      </div>
                    )}

                    {requestType === "OVERTIME" || overtimeMinutes !== "" ? (
                      <div>
                        <Label htmlFor="cr-mgr-ot">Số phút tăng ca</Label>
                        <Input
                          id="cr-mgr-ot"
                          className="mt-1 min-h-11"
                          type="number"
                          min={0}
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
                      <Label htmlFor="cr-mgr-reason">Lý do</Label>
                      <Textarea
                        id="cr-mgr-reason"
                        className="mt-1 min-h-20"
                        minLength={5}
                        maxLength={1000}
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                      />
                    </div>

                    <div>
                      <Label htmlFor="cr-mgr-edit-note">
                        Ghi chú chỉnh sửa (tùy chọn)
                      </Label>
                      <Input
                        id="cr-mgr-edit-note"
                        className="mt-1"
                        maxLength={300}
                        placeholder="Ví dụ: Điều chỉnh lại giờ chấm theo camera chi nhánh"
                        value={editNote}
                        onChange={(event) => setEditNote(event.target.value)}
                      />
                    </div>

                    <div className="flex flex-wrap justify-end gap-2 pt-1">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={updateWorkApproval.isPending}
                        onClick={() => setManagerEditing(false)}
                      >
                        Hủy
                      </Button>
                      <Button
                        type="button"
                        disabled={!canSaveManagerEdit}
                        onClick={saveManagerEdit}
                      >
                        {updateWorkApproval.isPending
                          ? "Đang lưu…"
                          : "Lưu thay đổi"}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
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
                    <p className="mb-2 text-sm font-medium">
                      Ảnh minh chứng ({existingPhotos.length})
                    </p>
                    {detailQuery.isLoading ? (
                      <p className="text-xs text-ink-muted">
                        Đang tải ảnh minh chứng…
                      </p>
                    ) : (
                      <EvidencePhotoGrid photos={existingPhotos} />
                    )}
                  </div>
                ) : null}
                  </>
                )}
              </section>

              {canEdit || canWithdraw ? (
                <section className="rounded-xl border border-border p-4">
                  {!editing ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {canEdit ? (
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            editedTimeFieldsRef.current = {
                              in1: false,
                              out1: false,
                              in2: false,
                              out2: false,
                            };
                            setEditing(true);
                          }}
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
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-medium text-ink">Ca 1</p>
                          {formatActualShiftHint(actualTimes.in1, actualTimes.out1) ? (
                            <span className="text-xs tabular-nums text-ink-muted">
                              {formatActualShiftHint(actualTimes.in1, actualTimes.out1)}
                            </span>
                          ) : null}
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <Label htmlFor="cr-edit-in1">Giờ vào 1</Label>
                            <TimeInput
                              id="cr-edit-in1"
                              aria-label="Giờ vào 1"
                              showSeconds={false}
                              className="mt-1 h-11"
                              value={checkIn1}
                              onChange={(val) => {
                                editedTimeFieldsRef.current.in1 = true;
                                setCheckIn1(val);
                              }}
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
                              onChange={(val) => {
                                editedTimeFieldsRef.current.out1 = true;
                                setCheckOut1(val);
                              }}
                            />
                          </div>
                        </div>
                      </div>

                      {showShift2 ? (
                        <div className="space-y-3 rounded-xl border border-dashed border-border bg-canvas/20 p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-medium text-ink">
                                Ca 2 (tùy chọn)
                              </p>
                              {formatActualShiftHint(actualTimes.in2, actualTimes.out2) ? (
                                <span className="text-xs tabular-nums text-ink-muted">
                                  {formatActualShiftHint(actualTimes.in2, actualTimes.out2)}
                                </span>
                              ) : null}
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-8 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                              onClick={() => {
                                editedTimeFieldsRef.current.in2 = true;
                                editedTimeFieldsRef.current.out2 = true;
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
                                onChange={(val) => {
                                  editedTimeFieldsRef.current.in2 = true;
                                  setCheckIn2(val);
                                }}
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
                                onChange={(val) => {
                                  editedTimeFieldsRef.current.out2 = true;
                                  setCheckOut2(val);
                                }}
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
                          Ảnh minh chứng * ({totalEditPhotoCount}/5)
                        </Label>
                        <EvidencePhotoAddButton
                          remainingSlots={Math.max(0, 5 - totalEditPhotoCount)}
                          onAddPhotos={(photos) =>
                            setNewPhotos((current) =>
                              [...current, ...photos].slice(
                                0,
                                Math.max(0, 5 - keptExistingPhotos.length),
                              ),
                            )
                          }
                          onProcessingChange={setCompressingPhotos}
                        />

                        <EvidencePhotoGrid
                          columnsClassName="grid-cols-3 gap-2 sm:grid-cols-5"
                          photos={[
                            ...keptExistingPhotos.map(({ url, index }) => ({
                              src: url,
                              key: `existing-${index}`,
                              label: `Ảnh hiện có ${index + 1}`,
                              onRemove: () =>
                                setRemovedPhotoIndexes((current) =>
                                  current.includes(index)
                                    ? current
                                    : [...current, index],
                                ),
                            })),
                            ...newPhotos.map((photo, index) => ({
                              src: photo,
                              key: `new-${index}-${photo.slice(-12)}`,
                              label: `Ảnh mới ${index + 1}`,
                              isNew: true,
                              onRemove: () =>
                                setNewPhotos((current) =>
                                  current.filter((_, i) => i !== index),
                                ),
                            })),
                          ]}
                        />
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
                  {(
                    history as Array<
                      NonNullable<AttendanceCorrectionRequest["history"]>[number] &
                        WorkApprovalEditHistoryMeta
                    >
                  ).map((entry) => {
                    const isManagerEdit = Boolean(entry.editedByManager);
                    return (
                      <li
                        key={entry.id}
                        className={
                          isManagerEdit
                            ? "border-l-2 border-sky-500 pl-3"
                            : "border-l-2 border-border pl-3"
                        }
                      >
                        <p className="text-sm font-medium">
                          {isManagerEdit
                            ? "Chỉnh sửa phiếu"
                            : (CORRECTION_HISTORY_LABEL[entry.action] ??
                              entry.action)}
                        </p>
                        <p className="mt-0.5 text-xs text-ink-muted">
                          {entry.actorName || "Hệ thống"} ·{" "}
                          {formatVnDateTime(entry.createdAt, "medium")}
                        </p>
                        {isManagerEdit && entry.changes?.length ? (
                          <ul className="mt-1.5 space-y-0.5 text-xs text-ink-muted">
                            {entry.changes.map((change, idx) => (
                              <li key={`${change.field}-${idx}`}>
                                • {formatHistoryChangeLine(change)}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {isManagerEdit ? (
                          entry.editNote ? (
                            <p className="mt-1 text-xs italic text-ink-muted">
                              Ghi chú: {entry.editNote}
                            </p>
                          ) : null
                        ) : entry.note ? (
                          <p className="mt-0.5 text-xs text-ink-muted">
                            {entry.note}
                          </p>
                        ) : null}
                      </li>
                    );
                  })}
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
  const [compressingPhotos, setCompressingPhotos] = useState(false);
  const createCorrection = useCreateAttendanceCorrection();
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!open) {
      submittingRef.current = false;
      setCompressingPhotos(false);
      return;
    }
    submittingRef.current = false;
    setWorkDate(defaultWorkDate ?? vnTodayIso());
    setCheckIn("");
    setCheckOut("");
    setReason("");
    setEvidencePhotos([]);
    setCompressingPhotos(false);
  }, [defaultWorkDate, open]);

  const invalid =
    createCorrection.isPending ||
    compressingPhotos ||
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
            <Label>Ảnh minh chứng (tùy chọn, {evidencePhotos.length}/5 ảnh)</Label>
            <EvidencePhotoAddButton
              remainingSlots={Math.max(0, 5 - evidencePhotos.length)}
              onAddPhotos={(photos) =>
                setEvidencePhotos((current) =>
                  [...current, ...photos].slice(0, 5),
                )
              }
              onProcessingChange={setCompressingPhotos}
            />
          </div>
          <EvidencePhotoGrid
            photos={evidencePhotos}
            columnsClassName="grid-cols-3 gap-2 sm:grid-cols-5"
            onRemove={(index) =>
              setEvidencePhotos((current) =>
                current.filter((_, i) => i !== index),
              )
            }
          />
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
