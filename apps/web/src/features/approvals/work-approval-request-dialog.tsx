"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  ImagePlus,
  Plus,
  Trash2,
  Upload,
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
import {
  useAttendanceBranchOptions,
  useAttendanceList,
  useCreateAttendanceApprovalRequest,
  useCreateAttendanceCorrection,
  useManualAttendanceLocations,
  useManualAttendanceSuggestions,
  useManualAttendanceWorkSchedules,
} from "@/features/attendance/api";
import {
  ATTENDANCE_INCIDENT_LABELS,
  buildIncidentPrefillReason,
  isGpsAttendanceIncident,
  resetEmployeeIncidentCounters,
  type AttendanceIncidentAppliesTo,
  type AttendanceIncidentPrefill,
} from "@/features/attendance/incident-suggestion";
import { useEmployees } from "@/features/employees/api";
import {
  formatLeaveTypeName,
  uploadLeaveDoc,
  useCreateLeave,
  useLeaveBalances,
  useLeaveTypes,
} from "@/features/leave/api";
import { useAuthStore } from "@/stores/auth-store";
import {
  formatVnTime,
  vnIsoFromWorkDateAndTime,
  vnTodayIso,
} from "@/lib/vn-time";

export type WorkApprovalCategory = "LEAVE" | "ATTENDANCE" | "EXCEPTION";

export type WorkApprovalAttendanceType =
  | "MISSED_PUNCH"
  | "WRONG_SCHEDULE"
  | "LATE_ARRIVAL"
  | "OVERTIME";

export type WorkApprovalLegacyExceptionType =
  | "GPS_UNAVAILABLE"
  | "GPS_PERMISSION_DENIED"
  | "OUTSIDE_GEOFENCE"
  | "CAMERA_PERMISSION_DENIED"
  | "FACE_UNRECOGNIZED"
  | "OTHER";

export type WorkApprovalDefaultType =
  | "LEAVE"
  | `LEAVE:${string}`
  | WorkApprovalAttendanceType
  | WorkApprovalLegacyExceptionType;

export interface WorkApprovalRequestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultCategory?: WorkApprovalCategory;
  defaultType?: WorkApprovalDefaultType;
  defaultDate?: string;
  employeeId?: string;
  incidentPrefill?: AttendanceIncidentPrefill | null;
  onSuccess?: () => void;
}

const MANUAL_ATTENDANCE_TYPES = new Set<WorkApprovalAttendanceType>([
  "MISSED_PUNCH",
  "WRONG_SCHEDULE",
  "LATE_ARRIVAL",
  "OVERTIME",
]);

function isCompleteTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

function timeToMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function inclusiveDays(fromDate: string, toDate: string): number {
  if (!fromDate || !toDate || fromDate > toDate) return 0;
  const start = new Date(`${fromDate}T12:00:00+07:00`);
  const end = new Date(`${toDate}T12:00:00+07:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  return Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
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
  return canvas.toDataURL("image/jpeg", 0.75);
}

export function WorkApprovalRequestDialog({
  open,
  onOpenChange,
  defaultCategory,
  defaultType = "MISSED_PUNCH",
  defaultDate,
  employeeId: lockedEmployeeId,
  incidentPrefill = null,
  onSuccess,
}: WorkApprovalRequestDialogProps) {
  const today = vnTodayIso();
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const user = useAuthStore((s) => s.user);
  const ownEmployeeId = user?.employeeId ?? "";

  const canCreateLeave = hasPermission("leave:create");
  const canReadLeave = hasPermission("leave:read");
  const canCreateAttendance = hasPermission("attendance:create");
  const canReadAttendance = hasPermission("attendance:read");
  const canReadEmployees = hasPermission("employee:read");
  const canApproveLeave = hasPermission("leave:approve");
  const canUpdateAttendance = hasPermission("attendance:update");
  const canReviewAttendance = hasPermission("attendance:review");

  const [selectedValue, setSelectedValue] = useState<string>("MISSED_PUNCH");
  const [pickedEmployeeId, setPickedEmployeeId] = useState<string>("");

  // Shared fields preserved across type switches
  const [workDate, setWorkDate] = useState<string>(defaultDate ?? today);
  const [endDate, setEndDate] = useState<string>(defaultDate ?? today);
  const [reason, setReason] = useState<string>("");
  const [evidencePhotos, setEvidencePhotos] = useState<string[]>([]);
  const [docKey, setDocKey] = useState<string | null>(null);
  const [docName, setDocName] = useState<string>("");
  const [uploadingDoc, setUploadingDoc] = useState(false);

  // Bù công & Đổi ca
  const [workScheduleId, setWorkScheduleId] = useState<string>("");
  const [branchId, setBranchId] = useState<string>("");
  const [secondBranchId, setSecondBranchId] = useState<string>("");
  const [showShift2, setShowShift2] = useState<boolean>(false);
  const [checkIn1, setCheckIn1] = useState<string>("");
  const [checkOut1, setCheckOut1] = useState<string>("");
  const [checkIn2, setCheckIn2] = useState<string>("");
  const [checkOut2, setCheckOut2] = useState<string>("");

  // Đi muộn / Tăng ca
  const [lateArrivalTime, setLateArrivalTime] = useState<string>("");
  const [overtimeMinutes, setOvertimeMinutes] = useState<string>("");

  // Chế độ đơn sự cố chấm công điền sẵn (chỉ mở từ gợi ý sau 3 lần lỗi)
  const [incidentAppliesTo, setIncidentAppliesTo] =
    useState<AttendanceIncidentAppliesTo>("CHECK_IN");
  const [incidentTime, setIncidentTime] = useState<string>("");
  const [incidentBranchLocationId, setIncidentBranchLocationId] =
    useState<string>("");

  // Track whether user manually changed suggested schedule/branch in this form session
  const manualScheduleRef = useRef(false);
  const manualBranchRef = useRef(false);
  const manualSecondBranchRef = useRef(false);
  const manualShift2Ref = useRef(false);
  const manualIncidentLocationRef = useRef(false);
  const submittingRef = useRef(false);

  const isIncidentMode = Boolean(incidentPrefill);
  const isLeaveMode =
    !isIncidentMode &&
    (selectedValue === "LEAVE" || selectedValue.startsWith("LEAVE:"));
  const selectedLeaveTypeId =
    !isIncidentMode && selectedValue.startsWith("LEAVE:")
      ? selectedValue.slice("LEAVE:".length)
      : "";
  const attendanceType: WorkApprovalAttendanceType | null =
    isIncidentMode || isLeaveMode
      ? null
      : MANUAL_ATTENDANCE_TYPES.has(selectedValue as WorkApprovalAttendanceType)
        ? (selectedValue as WorkApprovalAttendanceType)
        : "MISSED_PUNCH";

  const canPickEmployee = Boolean(
    !isIncidentMode &&
      !lockedEmployeeId &&
      canReadEmployees &&
      (isLeaveMode
        ? canApproveLeave
        : attendanceType === "MISSED_PUNCH"
          ? canUpdateAttendance || canReviewAttendance
          : canUpdateAttendance),
  );

  const targetEmployeeId = isIncidentMode
    ? (incidentPrefill?.targetEmployeeId || lockedEmployeeId || ownEmployeeId)
    : lockedEmployeeId
      ? lockedEmployeeId
      : canPickEmployee
        ? pickedEmployeeId || ownEmployeeId
        : ownEmployeeId;

  // Queries
  const { data: leaveTypes } = useLeaveTypes(
    open && !isIncidentMode && (canCreateLeave || canReadLeave),
  );
  const { data: leaveBalances } = useLeaveBalances(
    open && isLeaveMode && (canCreateLeave || canReadLeave)
      ? targetEmployeeId
      : "",
  );
  const { data: schedules } = useManualAttendanceWorkSchedules(
    open && canCreateAttendance && canReadAttendance,
  );
  const { data: branches } = useAttendanceBranchOptions(
    open && canCreateAttendance && canReadAttendance,
  );
  const { data: manualLocations, isLoading: manualLocationsLoading } =
    useManualAttendanceLocations(
      targetEmployeeId,
      open && isIncidentMode && canCreateAttendance && Boolean(targetEmployeeId),
    );
  const { data: suggestions, isFetching: suggestionsFetching } =
    useManualAttendanceSuggestions(
      targetEmployeeId,
      open &&
        canCreateAttendance &&
        (canReadAttendance || isIncidentMode) &&
        Boolean(targetEmployeeId) &&
        Boolean(workDate),
      workDate,
    );
  const { data: dayRecords } = useAttendanceList(
    workDate,
    open &&
      !isLeaveMode &&
      canReadAttendance &&
      Boolean(workDate) &&
      Boolean(targetEmployeeId),
  );
  const { data: employees } = useEmployees(
    { pageSize: 100, sortBy: "fullName", sortOrder: "asc" },
    open && canReadEmployees && canPickEmployee,
  );

  const createLeave = useCreateLeave();
  const createCorrection = useCreateAttendanceCorrection();
  const createApproval = useCreateAttendanceApprovalRequest();

  const dayRecord = useMemo(
    () =>
      dayRecords?.find(
        (item) =>
          item.employee.id === targetEmployeeId &&
          !item.isScheduledPlaceholder &&
          !item.id.startsWith("scheduled:"),
      ),
    [dayRecords, targetEmployeeId],
  );
  const hasExistingSession2 = Boolean(
    dayRecord?.sessions?.some((session) => session.sequence === 2),
  );

  const selectedLeaveType = useMemo(
    () => leaveTypes?.find((item) => item.id === selectedLeaveTypeId),
    [leaveTypes, selectedLeaveTypeId],
  );

  const selectedLeaveBalance = useMemo(() => {
    if (!selectedLeaveType || !leaveBalances?.length) return undefined;
    const targetYear = Number(workDate.slice(0, 4)) || new Date().getFullYear();
    return (
      leaveBalances.find(
        (b) =>
          b.leaveType.id === selectedLeaveType.id && b.year === targetYear,
      ) ?? leaveBalances.find((b) => b.leaveType.id === selectedLeaveType.id)
    );
  }, [leaveBalances, selectedLeaveType, workDate]);

  const selectedSchedule = useMemo(
    () => schedules?.find((item) => item.id === workScheduleId),
    [schedules, workScheduleId],
  );
  const scheduleIsSplit = Boolean(
    selectedSchedule?.secondStartTime && selectedSchedule?.secondEndTime,
  );
  const effectiveSplitShift = selectedSchedule
    ? scheduleIsSplit
    : Boolean(suggestions?.isSplitShift);

  // Initialize form state when dialog opens
  useEffect(() => {
    if (!open) {
      submittingRef.current = false;
      return;
    }
    submittingRef.current = false;
    manualScheduleRef.current = false;
    manualBranchRef.current = false;
    manualSecondBranchRef.current = false;
    manualShift2Ref.current = false;
    manualIncidentLocationRef.current = false;

    if (incidentPrefill) {
      const prefillDate = incidentPrefill.workDate || vnTodayIso();
      setWorkDate(prefillDate);
      setEndDate(prefillDate);
      setIncidentAppliesTo(incidentPrefill.appliesTo);
      setIncidentTime(incidentPrefill.occurredTime || "");
      setWorkScheduleId(incidentPrefill.workScheduleId ?? "");
      setBranchId(incidentPrefill.branchId ?? "");
      setSecondBranchId("");
      setIncidentBranchLocationId(incidentPrefill.branchLocationId ?? "");
      setReason(
        incidentPrefill.reason?.trim() ||
          buildIncidentPrefillReason({
            exceptionType: incidentPrefill.exceptionType,
            appliesTo: incidentPrefill.appliesTo,
            workDate: prefillDate,
            occurredTime: incidentPrefill.occurredTime,
            failureCount: incidentPrefill.failureCount,
            branchName: incidentPrefill.branchName,
          }),
      );
      setEvidencePhotos(
        incidentPrefill.initialEvidencePhoto &&
          incidentPrefill.exceptionType !== "CAMERA_PERMISSION_DENIED"
          ? [incidentPrefill.initialEvidencePhoto]
          : [],
      );
      setDocKey(null);
      setDocName("");
      setCheckIn1("");
      setCheckOut1("");
      setCheckIn2("");
      setCheckOut2("");
      setLateArrivalTime("");
      setOvertimeMinutes("");
      setPickedEmployeeId(
        incidentPrefill.targetEmployeeId ?? lockedEmployeeId ?? ownEmployeeId,
      );
      return;
    }

    const initialDate = defaultDate ?? vnTodayIso();
    setWorkDate(initialDate);
    setEndDate(initialDate);
    setReason("");
    setEvidencePhotos([]);
    setDocKey(null);
    setDocName("");
    setCheckIn1("");
    setCheckOut1("");
    setCheckIn2("");
    setCheckOut2("");
    setLateArrivalTime("");
    setOvertimeMinutes("");
    setIncidentAppliesTo("CHECK_IN");
    setIncidentTime("");
    setIncidentBranchLocationId("");
    setPickedEmployeeId(lockedEmployeeId ?? ownEmployeeId);

    // Resolve initial type
    if (defaultType.startsWith("LEAVE:") && canCreateLeave) {
      setSelectedValue(defaultType);
    } else if (
      (defaultType === "LEAVE" || defaultCategory === "LEAVE") &&
      canCreateLeave
    ) {
      setSelectedValue("LEAVE");
    } else if (canCreateAttendance) {
      const nextAttendanceType = MANUAL_ATTENDANCE_TYPES.has(
        defaultType as WorkApprovalAttendanceType,
      )
        ? (defaultType as WorkApprovalAttendanceType)
        : "MISSED_PUNCH";
      setSelectedValue(nextAttendanceType);
    } else if (canCreateLeave) {
      setSelectedValue("LEAVE");
    } else {
      setSelectedValue("MISSED_PUNCH");
    }
  }, [
    canCreateAttendance,
    canCreateLeave,
    defaultCategory,
    defaultDate,
    defaultType,
    incidentPrefill,
    lockedEmployeeId,
    open,
    ownEmployeeId,
  ]);

  // Once leaveTypes arrive, upgrade bare "LEAVE" to the first real LeaveType
  useEffect(() => {
    if (!open || isIncidentMode || selectedValue !== "LEAVE" || !leaveTypes?.length) return;
    setSelectedValue(`LEAVE:${leaveTypes[0].id}`);
  }, [isIncidentMode, leaveTypes, open, selectedValue]);

  // Reset manual overrides only when switching employee (preserve user manual edits across workDate changes)
  useEffect(() => {
    if (!open) return;
    manualScheduleRef.current = false;
    manualBranchRef.current = false;
    manualSecondBranchRef.current = false;
    manualShift2Ref.current = false;
    manualIncidentLocationRef.current = false;
  }, [open, targetEmployeeId]);

  // Apply backend manual-suggestions?workDate=... for schedule, branch, and secondBranch
  useEffect(() => {
    if (!open || isLeaveMode) return;
    if (suggestionsFetching && !suggestions && !incidentPrefill) return;

    if (!manualScheduleRef.current) {
      const nextScheduleId =
        incidentPrefill?.workScheduleId ||
        suggestions?.workScheduleId ||
        schedules?.[0]?.id ||
        "";
      if (nextScheduleId) setWorkScheduleId(nextScheduleId);
    }
    if (!manualBranchRef.current) {
      const nextBranchId =
        incidentPrefill?.branchId ||
        suggestions?.branchId ||
        branches?.[0]?.id ||
        "";
      if (nextBranchId) {
        setBranchId(nextBranchId);
      }
    }
    if (!isIncidentMode && !manualSecondBranchRef.current) {
      const fallbackBranchId =
        suggestions?.branchId ?? branches?.[0]?.id ?? "";
      const nextSecondBranchId =
        suggestions?.secondBranchId ?? fallbackBranchId;
      if (nextSecondBranchId) {
        setSecondBranchId(nextSecondBranchId);
      }
    }
  }, [
    branches,
    incidentPrefill,
    isIncidentMode,
    isLeaveMode,
    open,
    schedules,
    suggestions,
    suggestionsFetching,
  ]);

  // Auto-resolve branchLocationId for prefilled incident mode
  useEffect(() => {
    if (!open || !isIncidentMode || manualIncidentLocationRef.current) return;
    const locations = manualLocations ?? [];
    const byPrefillLocation = incidentPrefill?.branchLocationId
      ? locations.find((loc) => loc.id === incidentPrefill.branchLocationId)?.id ??
        incidentPrefill.branchLocationId
      : "";
    const byPrefillBranch = incidentPrefill?.branchId
      ? locations.find((loc) => loc.branchId === incidentPrefill.branchId)?.id ?? ""
      : "";
    const bySuggestionLocation = suggestions?.branchLocationId ?? "";
    const bySuggestionBranch = suggestions?.branchId
      ? locations.find((loc) => loc.branchId === suggestions.branchId)?.id ?? ""
      : "";
    const nextLocationId =
      byPrefillLocation ||
      byPrefillBranch ||
      bySuggestionLocation ||
      bySuggestionBranch ||
      locations[0]?.id ||
      "";
    if (nextLocationId) {
      setIncidentBranchLocationId(nextLocationId);
    }
  }, [
    incidentPrefill,
    isIncidentMode,
    manualLocations,
    open,
    suggestions,
  ]);

  // Auto-open Shift 2 block when suggested or selected schedule is split-shift unless manually toggled
  useEffect(() => {
    if (!open || attendanceType !== "MISSED_PUNCH") return;
    if (manualShift2Ref.current) return;
    if (effectiveSplitShift) {
      setShowShift2(true);
    } else {
      setShowShift2(false);
      setCheckIn2("");
      setCheckOut2("");
    }
  }, [attendanceType, effectiveSplitShift, open]);

  // Keep endDate >= workDate when workDate advances
  useEffect(() => {
    if (isLeaveMode && workDate && (!endDate || endDate < workDate)) {
      setEndDate(workDate);
    }
  }, [endDate, isLeaveMode, workDate]);

  const addPhotos = async (files: FileList | null) => {
    const remaining = 5 - evidencePhotos.length;
    if (remaining <= 0) return;
    const picked = Array.from(files ?? [])
      .filter((file) => file.type.startsWith("image/"))
      .slice(0, remaining);
    if (!picked.length) return;
    try {
      const compressed = await Promise.all(picked.map(compressEvidencePhoto));
      setEvidencePhotos((current) => [...current, ...compressed].slice(0, 5));
    } catch {
      toast.error("Không thể đọc ảnh minh chứng.");
    }
  };

  const handleUploadDoc = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setUploadingDoc(true);
    try {
      const key = await uploadLeaveDoc(file);
      setDocKey(key);
      setDocName(file.name);
      toast.success("Đã tải tệp minh chứng");
    } catch {
      toast.error("Không thể tải tệp lên");
    } finally {
      setUploadingDoc(false);
    }
  };

  // Validation messages & disabled logic
  const leaveDays = isLeaveMode ? inclusiveDays(workDate, endDate) : 0;
  const leaveRemaining =
    selectedLeaveType && selectedLeaveType.defaultQuota > 0
      ? (selectedLeaveBalance?.remaining ?? selectedLeaveType.defaultQuota)
      : null;
  const leaveAllocated =
    selectedLeaveType && selectedLeaveType.defaultQuota > 0
      ? (selectedLeaveBalance?.allocated ?? selectedLeaveType.defaultQuota)
      : null;
  const leaveExceedsQuota = Boolean(
    isLeaveMode &&
      leaveRemaining !== null &&
      leaveDays > 0 &&
      leaveDays > leaveRemaining,
  );

  const missedPunchTimeError = useMemo(() => {
    if (attendanceType !== "MISSED_PUNCH") return "";
    const fields = [checkIn1, checkOut1, ...(showShift2 ? [checkIn2, checkOut2] : [])];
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
    if (
      showShift2 &&
      isCompleteTime(checkOut2) &&
      !isCompleteTime(checkIn2) &&
      !hasExistingSession2
    ) {
      return "Cần nhập giờ vào ca 2 trước khi nhập giờ ra ca 2.";
    }
    return "";
  }, [
    attendanceType,
    checkIn1,
    checkIn2,
    checkOut1,
    checkOut2,
    hasExistingSession2,
    showShift2,
  ]);

  const hasMissedPunchTime = Boolean(
    isCompleteTime(checkIn1) ||
      isCompleteTime(checkOut1) ||
      (showShift2 && (isCompleteTime(checkIn2) || isCompleteTime(checkOut2))),
  );

  const lateDiffMinutes = useMemo(() => {
    if (
      attendanceType !== "LATE_ARRIVAL" ||
      !suggestions?.startTime ||
      !isCompleteTime(lateArrivalTime) ||
      !isCompleteTime(suggestions.startTime)
    ) {
      return null;
    }
    const diff =
      timeToMinutes(lateArrivalTime) - timeToMinutes(suggestions.startTime);
    return diff > 0 ? diff : null;
  }, [attendanceType, lateArrivalTime, suggestions?.startTime]);

  const pending =
    createLeave.isPending ||
    createCorrection.isPending ||
    createApproval.isPending ||
    uploadingDoc;

  const isInvalid = useMemo(() => {
    if (pending || !targetEmployeeId || !workDate) return true;
    const trimmedReason = reason.trim();

    if (isIncidentMode && incidentPrefill) {
      if (trimmedReason.length < 5 || trimmedReason.length > 1000) return true;
      if (workDate > today) return true;
      if (!isCompleteTime(incidentTime)) return true;
      if (
        isGpsAttendanceIncident(incidentPrefill.exceptionType) &&
        !incidentBranchLocationId
      ) {
        return true;
      }
      return false;
    }

    if (isLeaveMode) {
      if (!selectedLeaveType) return true;
      if (!endDate || endDate < workDate || leaveDays < 1) return true;
      if (trimmedReason.length < 3 || trimmedReason.length > 1000) return true;
      if (leaveExceedsQuota) return true;
      if (selectedLeaveType.requiresDoc && !docKey && !evidencePhotos.length) {
        return true;
      }
      return false;
    }

    if (trimmedReason.length < 5 || trimmedReason.length > 1000) return true;

    if (attendanceType === "MISSED_PUNCH") {
      if (workDate > today) return true;
      if (!workScheduleId || !branchId) return true;
      if (!hasMissedPunchTime || Boolean(missedPunchTimeError)) return true;
      return false;
    }

    if (attendanceType === "WRONG_SCHEDULE") {
      if (!workScheduleId || !branchId) return true;
      if (scheduleIsSplit && !secondBranchId) return true;
      return false;
    }

    if (attendanceType === "LATE_ARRIVAL") {
      return !isCompleteTime(lateArrivalTime);
    }

    if (attendanceType === "OVERTIME") {
      const minutes = Number(overtimeMinutes);
      return (
        workDate > today ||
        !dayRecord?.checkOutAt ||
        !Number.isInteger(minutes) ||
        minutes < 1 ||
        minutes > 1440
      );
    }

    return true;
  }, [
    attendanceType,
    branchId,
    dayRecord?.checkOutAt,
    docKey,
    endDate,
    evidencePhotos.length,
    hasMissedPunchTime,
    incidentBranchLocationId,
    incidentPrefill,
    incidentTime,
    isIncidentMode,
    isLeaveMode,
    lateArrivalTime,
    leaveDays,
    leaveExceedsQuota,
    missedPunchTimeError,
    overtimeMinutes,
    pending,
    reason,
    scheduleIsSplit,
    secondBranchId,
    selectedLeaveType,
    targetEmployeeId,
    today,
    workDate,
    workScheduleId,
  ]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || isInvalid) return;
    submittingRef.current = true;
    const trimmedReason = reason.trim();

    try {
      if (isIncidentMode && incidentPrefill) {
        const proposedIso = isCompleteTime(incidentTime)
          ? vnIsoFromWorkDateAndTime(workDate, incidentTime)
          : undefined;
        await createApproval.mutateAsync({
          employeeId: targetEmployeeId,
          ...(dayRecord ? { attendanceId: dayRecord.id } : {}),
          workDate,
          action: "REVIEW",
          exceptionType: incidentPrefill.exceptionType,
          appliesTo: incidentAppliesTo,
          ...(workScheduleId ? { workScheduleId } : {}),
          ...(incidentBranchLocationId
            ? { branchLocationId: incidentBranchLocationId }
            : {}),
          ...(incidentPrefill.exceptionType === "FACE_UNRECOGNIZED"
            ? {
                targetEmployeeId:
                  incidentPrefill.targetEmployeeId ?? targetEmployeeId,
              }
            : {}),
          ...(incidentAppliesTo === "CHECK_IN" && proposedIso
            ? { proposedCheckIn: proposedIso }
            : {}),
          ...(incidentAppliesTo === "CHECK_OUT" && proposedIso
            ? { proposedCheckOut: proposedIso }
            : {}),
          ...(incidentPrefill.lat !== undefined
            ? { lat: incidentPrefill.lat }
            : {}),
          ...(incidentPrefill.lng !== undefined
            ? { lng: incidentPrefill.lng }
            : {}),
          ...(incidentPrefill.accuracyMeters !== undefined
            ? { accuracyMeters: incidentPrefill.accuracyMeters }
            : {}),
          note: trimmedReason,
          ...(evidencePhotos.length ? { evidencePhotos } : {}),
        });
        resetEmployeeIncidentCounters(
          targetEmployeeId,
          workDate,
          incidentPrefill.exceptionType,
        );
      } else if (isLeaveMode && selectedLeaveType) {
        await createLeave.mutateAsync({
          ...(canPickEmployee && targetEmployeeId
            ? { employeeId: targetEmployeeId }
            : {}),
          leaveTypeId: selectedLeaveType.id,
          startDate: workDate,
          endDate,
          reason: trimmedReason,
          ...(docKey ? { documentUrl: docKey } : {}),
          ...(evidencePhotos.length ? { evidencePhotos } : {}),
        });
      } else if (attendanceType === "MISSED_PUNCH") {
        const defaultCorrectionType: AttendanceCorrectionType =
          ATTENDANCE_CORRECTION_TYPES[0];
        await createCorrection.mutateAsync({
          requestType: defaultCorrectionType,
          ...(targetEmployeeId && targetEmployeeId !== ownEmployeeId
            ? { employeeId: targetEmployeeId }
            : {}),
          ...(dayRecord ? { attendanceId: dayRecord.id } : {}),
          workDate,
          workScheduleId,
          branchId,
          ...(showShift2 && secondBranchId ? { secondBranchId } : {}),
          ...(isCompleteTime(checkIn1)
            ? { proposedCheckIn: vnIsoFromWorkDateAndTime(workDate, checkIn1) }
            : {}),
          ...(isCompleteTime(checkOut1)
            ? {
                proposedCheckOut: vnIsoFromWorkDateAndTime(workDate, checkOut1),
              }
            : {}),
          ...(showShift2 && isCompleteTime(checkIn2)
            ? {
                proposedCheckIn2: vnIsoFromWorkDateAndTime(workDate, checkIn2),
              }
            : {}),
          ...(showShift2 && isCompleteTime(checkOut2)
            ? {
                proposedCheckOut2: vnIsoFromWorkDateAndTime(
                  workDate,
                  checkOut2,
                ),
              }
            : {}),
          reason: trimmedReason,
          ...(evidencePhotos.length ? { evidencePhotos } : {}),
        });
      } else if (attendanceType === "WRONG_SCHEDULE") {
        await createApproval.mutateAsync({
          employeeId: targetEmployeeId,
          ...(dayRecord ? { attendanceId: dayRecord.id } : {}),
          workDate,
          action: "REVIEW",
          exceptionType: "WRONG_SCHEDULE",
          workScheduleId,
          workScheduleBranchIds: scheduleIsSplit
            ? [branchId, secondBranchId]
            : [branchId],
          note: trimmedReason,
          ...(evidencePhotos.length ? { evidencePhotos } : {}),
        });
      } else if (attendanceType === "LATE_ARRIVAL") {
        await createApproval.mutateAsync({
          employeeId: targetEmployeeId,
          ...(dayRecord ? { attendanceId: dayRecord.id } : {}),
          workDate,
          action: "REVIEW",
          exceptionType: "LATE_ARRIVAL",
          proposedCheckIn: vnIsoFromWorkDateAndTime(workDate, lateArrivalTime),
          note: trimmedReason,
          ...(evidencePhotos.length ? { evidencePhotos } : {}),
        });
      } else if (attendanceType === "OVERTIME" && dayRecord) {
        await createApproval.mutateAsync({
          employeeId: targetEmployeeId,
          attendanceId: dayRecord.id,
          workDate,
          action: "REVIEW",
          exceptionType: "OVERTIME",
          overtimeMinutes: Number(overtimeMinutes),
          note: trimmedReason,
          ...(evidencePhotos.length ? { evidencePhotos } : {}),
        });
      }

      onSuccess?.();
      onOpenChange(false);
    } catch {
      submittingRef.current = false;
    }
  };

  const hideCameraCapture =
    isIncidentMode &&
    incidentPrefill?.exceptionType === "CAMERA_PERMISSION_DENIED";

  const incidentRequiresLocation = Boolean(
    isIncidentMode &&
      incidentPrefill &&
      isGpsAttendanceIncident(incidentPrefill.exceptionType),
  );

  const reasonLabel =
    attendanceType === "OVERTIME" ? "Nội dung công việc *" : "Lý do *";

  const reasonPlaceholder = isIncidentMode
    ? "Mô tả thêm bối cảnh sự cố chấm công (nếu cần)"
    : isLeaveMode
      ? selectedLeaveType?.requiresDoc
        ? "Mô tả tình trạng sức khỏe"
        : "Nhập lý do nghỉ phép"
      : attendanceType === "MISSED_PUNCH"
        ? "VD: Quên chấm vào ca sáng"
        : attendanceType === "WRONG_SCHEDULE"
          ? "VD: Đổi sang ca chiều theo phân công cửa hàng"
          : attendanceType === "LATE_ARRIVAL"
            ? "VD: Kẹt xe hoặc có việc đột xuất buổi sáng"
            : attendanceType === "OVERTIME"
              ? "Mô tả công việc làm thêm giờ"
              : "Nhập nội dung cần quản lý xem xét";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <DialogTitle>Xin duyệt công</DialogTitle>
            <DialogDescription className="mt-1">
              {isIncidentMode && incidentPrefill
                ? "Đơn sự cố chấm công đã được điền sẵn từ lần chấm lỗi. Kiểm tra thông tin rồi bấm Gửi phiếu."
                : !canPickEmployee && user?.fullName
                  ? `${user.fullName} · Chọn loại phiếu và điền thông tin để gửi quản lý duyệt.`
                  : "Chọn loại phiếu và điền đầy đủ thông tin để gửi quản lý xét duyệt."}
            </DialogDescription>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Đóng"
            title="Đóng"
            onClick={() => onOpenChange(false)}
          >
            <X />
          </Button>
        </div>

        <form className="mt-4 space-y-4" onSubmit={(e) => void handleSubmit(e)}>
          {canPickEmployee ? (
            <div>
              <Label htmlFor="work-approval-employee">Nhân viên *</Label>
              <Select
                id="work-approval-employee"
                className="mt-1"
                value={targetEmployeeId}
                onChange={(event) => setPickedEmployeeId(event.target.value)}
              >
                <option value="">— Chọn nhân viên —</option>
                {(employees?.items ?? []).map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName} · {emp.employeeNo}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}

          {isIncidentMode && incidentPrefill ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-amber-200 bg-amber-50/90 p-3.5 text-sm text-amber-950">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="size-4 shrink-0 text-amber-600" />
                    <span>Đơn sự cố chấm công (điền sẵn)</span>
                  </div>
                  <Badge tone="amber">
                    Lần {incidentPrefill.failureCount}/{incidentPrefill.threshold}
                  </Badge>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-amber-900">
                  <span className="text-amber-800">Loại sự cố:</span>
                  <span className="rounded-md bg-white/80 px-2 py-0.5 font-semibold text-amber-950 ring-1 ring-amber-200">
                    {ATTENDANCE_INCIDENT_LABELS[incidentPrefill.exceptionType]}
                  </span>
                </div>
                <p className="mt-2 text-xs text-amber-800">
                  Loại sự cố được khóa theo lỗi chấm công vừa gặp. Phiếu chỉ được gửi sau khi bạn kiểm tra và bấm Gửi phiếu.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <Label htmlFor="wa-inc-date">Ngày *</Label>
                  <Input
                    id="wa-inc-date"
                    className="mt-1 min-h-11"
                    type="date"
                    required
                    max={today}
                    value={workDate}
                    onChange={(event) => setWorkDate(event.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="wa-inc-turn">Lượt chấm *</Label>
                  <Select
                    id="wa-inc-turn"
                    className="mt-1 min-h-11"
                    value={incidentAppliesTo}
                    onChange={(event) =>
                      setIncidentAppliesTo(
                        event.target.value as AttendanceIncidentAppliesTo,
                      )
                    }
                  >
                    <option value="CHECK_IN">Vào (Check-in)</option>
                    <option value="CHECK_OUT">Ra (Check-out)</option>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="wa-inc-time">Giờ ghi nhận *</Label>
                  <TimeInput
                    id="wa-inc-time"
                    aria-label="Giờ ghi nhận"
                    showSeconds={false}
                    required
                    className="mt-1 h-11"
                    value={incidentTime}
                    onChange={setIncidentTime}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="wa-inc-schedule">Ca làm</Label>
                  <Select
                    id="wa-inc-schedule"
                    className="mt-1 min-h-11"
                    value={workScheduleId}
                    onChange={(event) => {
                      manualScheduleRef.current = true;
                      setWorkScheduleId(event.target.value);
                    }}
                  >
                    <option value="">
                      {incidentPrefill.workScheduleName && !schedules?.length
                        ? incidentPrefill.workScheduleName
                        : "— Chọn ca làm —"}
                    </option>
                    {(schedules ?? []).map((schedule) => (
                      <option key={schedule.id} value={schedule.id}>
                        {schedule.name} · {schedule.startTime}–
                        {schedule.endTime}
                        {schedule.secondStartTime && schedule.secondEndTime
                          ? ` · ${schedule.secondStartTime}–${schedule.secondEndTime}`
                          : ""}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="wa-inc-location">
                    {incidentRequiresLocation
                      ? "Chi nhánh / Điểm chấm công *"
                      : "Chi nhánh / Điểm chấm công"}
                  </Label>
                  <Select
                    id="wa-inc-location"
                    className="mt-1 min-h-11"
                    value={incidentBranchLocationId}
                    disabled={manualLocationsLoading}
                    onChange={(event) => {
                      manualIncidentLocationRef.current = true;
                      setIncidentBranchLocationId(event.target.value);
                    }}
                  >
                    <option value="">
                      {manualLocationsLoading
                        ? "Đang tải điểm chấm…"
                        : incidentPrefill.branchName && !manualLocations?.length
                          ? incidentPrefill.branchName
                          : "— Chọn điểm chấm công —"}
                    </option>
                    {(manualLocations ?? []).map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name && loc.name !== loc.branchName
                          ? `${loc.branchName} · ${loc.name}`
                          : loc.branchName}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              {incidentRequiresLocation &&
              !manualLocationsLoading &&
              !incidentBranchLocationId ? (
                <p className="text-xs text-rose-600">
                  Vui lòng chọn chi nhánh / điểm chấm công để quản lý đối chiếu vị trí.
                </p>
              ) : null}

              {workDate > today ? (
                <p className="text-xs text-rose-600">
                  Ngày ghi nhận sự cố không được sau ngày hôm nay.
                </p>
              ) : null}
            </div>
          ) : (
            <div>
              <Label htmlFor="work-approval-type">Loại phiếu / Lý do *</Label>
              <Select
                id="work-approval-type"
                className="mt-1"
                value={selectedValue}
                onChange={(event) => setSelectedValue(event.target.value)}
              >
                {canCreateLeave ? (
                  <optgroup label="Nghỉ phép">
                    {leaveTypes?.length ? (
                      leaveTypes.map((type) => (
                        <option key={type.id} value={`LEAVE:${type.id}`}>
                          {formatLeaveTypeName(type.name)}
                        </option>
                      ))
                    ) : (
                      <option value="LEAVE">Nghỉ phép (đang tải…)</option>
                    )}
                  </optgroup>
                ) : null}
                {canCreateAttendance ? (
                  <optgroup label="Chấm công & Bù công">
                    <option value="MISSED_PUNCH">Bù công (Quên chấm công)</option>
                    <option value="WRONG_SCHEDULE">Đổi / bổ sung ca</option>
                    <option value="LATE_ARRIVAL">Xin đi muộn</option>
                    <option value="OVERTIME">Làm thêm giờ</option>
                  </optgroup>
                ) : null}
              </Select>
            </div>
          )}

          {/* 1. NHÓM NGHỈ PHÉP */}
          {isLeaveMode ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="wa-leave-from">Từ ngày *</Label>
                  <Input
                    id="wa-leave-from"
                    className="mt-1 min-h-11"
                    type="date"
                    required
                    value={workDate}
                    onChange={(event) => setWorkDate(event.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="wa-leave-to">Đến ngày *</Label>
                  <Input
                    id="wa-leave-to"
                    className="mt-1 min-h-11"
                    type="date"
                    required
                    min={workDate}
                    value={endDate}
                    onChange={(event) => setEndDate(event.target.value)}
                  />
                </div>
              </div>

              {selectedLeaveType ? (
                <div
                  className={`rounded-xl border px-3 py-2 text-xs ${
                    leaveExceedsQuota
                      ? "border-rose-200 bg-rose-50 text-rose-700"
                      : "border-border bg-canvas/70 text-ink-muted"
                  }`}
                >
                  <span>Số ngày nghỉ: {leaveDays} ngày</span>
                  {leaveRemaining !== null && leaveAllocated !== null ? (
                    <>
                      <span>
                        {" "}
                        · Quỹ phép còn: {leaveRemaining} / {leaveAllocated} ngày
                      </span>
                      {leaveExceedsQuota ? (
                        <span className="ml-1 font-semibold">
                          (Vượt quá quỹ phép còn lại)
                        </span>
                      ) : null}
                    </>
                  ) : selectedLeaveType.requiresDoc ? (
                    <span>
                      {" "}
                      · Bắt buộc đính kèm giấy khám bệnh / đơn thuốc hoặc ảnh
                      minh chứng
                    </span>
                  ) : (
                    <span> · Không trừ phép năm</span>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 2.1 BÙ CÔNG (MISSED_PUNCH) */}
          {attendanceType === "MISSED_PUNCH" ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="wa-mp-date">Ngày bù công *</Label>
                  <Input
                    id="wa-mp-date"
                    className="mt-1 min-h-11"
                    type="date"
                    required
                    max={today}
                    value={workDate}
                    onChange={(event) => setWorkDate(event.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="wa-mp-schedule">Ca làm *</Label>
                  <Select
                    id="wa-mp-schedule"
                    className="mt-1 min-h-11"
                    value={workScheduleId}
                    onChange={(event) => {
                      manualScheduleRef.current = true;
                      manualShift2Ref.current = false;
                      setWorkScheduleId(event.target.value);
                    }}
                  >
                    <option value="">— Chọn ca làm —</option>
                    {(schedules ?? []).map((schedule) => (
                      <option key={schedule.id} value={schedule.id}>
                        {schedule.name} · {schedule.startTime}–
                        {schedule.endTime}
                        {schedule.secondStartTime && schedule.secondEndTime
                          ? ` · ${schedule.secondStartTime}–${schedule.secondEndTime}`
                          : ""}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div
                className={
                  showShift2
                    ? "grid grid-cols-1 gap-4 sm:grid-cols-2"
                    : "grid grid-cols-1 gap-4"
                }
              >
                <div>
                  <Label htmlFor="wa-mp-branch1">
                    {showShift2 ? "Chi nhánh ca 1 *" : "Chi nhánh *"}
                  </Label>
                  <Select
                    id="wa-mp-branch1"
                    className="mt-1 min-h-11"
                    value={branchId}
                    onChange={(event) => {
                      manualBranchRef.current = true;
                      const next = event.target.value;
                      setBranchId(next);
                      if (!secondBranchId) setSecondBranchId(next);
                    }}
                  >
                    <option value="">— Chọn chi nhánh —</option>
                    {(branches ?? []).map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </Select>
                </div>
                {showShift2 ? (
                  <div>
                    <Label htmlFor="wa-mp-branch2">Chi nhánh ca 2</Label>
                    <Select
                      id="wa-mp-branch2"
                      className="mt-1 min-h-11"
                      value={secondBranchId}
                      onChange={(event) => {
                        manualSecondBranchRef.current = true;
                        setSecondBranchId(event.target.value);
                      }}
                    >
                      <option value="">Cùng chi nhánh ca 1</option>
                      {(branches ?? []).map((branch) => (
                        <option key={branch.id} value={branch.id}>
                          {branch.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                ) : null}
              </div>

              {dayRecord ? (
                <p className="rounded-xl border border-border bg-canvas/70 px-3 py-2 text-xs text-ink-muted">
                  Đã chấm ngày này: Vào{" "}
                  {formatVnTime(dayRecord.checkInAt, { seconds: false }) ||
                    "--:--"}{" "}
                  · Ra{" "}
                  {formatVnTime(dayRecord.checkOutAt, { seconds: false }) ||
                    "--:--"}
                </p>
              ) : null}

              {/* Khối Ca 1 */}
              <div className="space-y-3 rounded-xl border border-border bg-canvas/30 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-ink">Ca 1</span>
                  {selectedSchedule ? (
                    <span className="text-xs text-ink-muted">
                      Giờ chuẩn: {selectedSchedule.startTime} –{" "}
                      {selectedSchedule.endTime}
                    </span>
                  ) : null}
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="wa-mp-in1">Giờ vào 1</Label>
                    <TimeInput
                      id="wa-mp-in1"
                      aria-label="Giờ vào 1"
                      showSeconds={false}
                      className="mt-1 h-11"
                      value={checkIn1}
                      onChange={setCheckIn1}
                    />
                  </div>
                  <div>
                    <Label htmlFor="wa-mp-out1">Giờ ra 1</Label>
                    <TimeInput
                      id="wa-mp-out1"
                      aria-label="Giờ ra 1"
                      showSeconds={false}
                      className="mt-1 h-11"
                      value={checkOut1}
                      onChange={setCheckOut1}
                    />
                  </div>
                </div>
              </div>

              {/* Khối Ca 2 */}
              {showShift2 ? (
                <div className="space-y-3 rounded-xl border border-dashed border-border bg-canvas/20 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-ink">
                        Ca 2 (tùy chọn)
                      </span>
                      {selectedSchedule?.secondStartTime &&
                      selectedSchedule?.secondEndTime ? (
                        <span className="text-xs text-ink-muted">
                          Giờ chuẩn: {selectedSchedule.secondStartTime} –{" "}
                          {selectedSchedule.secondEndTime}
                        </span>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                      onClick={() => {
                        manualShift2Ref.current = true;
                        setShowShift2(false);
                        setCheckIn2("");
                        setCheckOut2("");
                      }}
                    >
                      <Trash2 className="size-3.5" /> Xóa ca 2
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="wa-mp-in2">Giờ vào 2</Label>
                      <TimeInput
                        id="wa-mp-in2"
                        aria-label="Giờ vào 2"
                        showSeconds={false}
                        className="mt-1 h-11"
                        value={checkIn2}
                        onChange={setCheckIn2}
                      />
                    </div>
                    <div>
                      <Label htmlFor="wa-mp-out2">Giờ ra 2</Label>
                      <TimeInput
                        id="wa-mp-out2"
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
                    onClick={() => {
                      manualShift2Ref.current = true;
                      setShowShift2(true);
                      if (!secondBranchId && branchId) {
                        setSecondBranchId(branchId);
                      }
                    }}
                  >
                    <Plus className="size-4" /> Thêm ca 2
                  </Button>
                </div>
              )}

              {missedPunchTimeError ? (
                <p className="text-xs text-rose-600">{missedPunchTimeError}</p>
              ) : null}
            </div>
          ) : null}

          {/* 2.2 ĐỔI / BỔ SUNG CA (WRONG_SCHEDULE) */}
          {attendanceType === "WRONG_SCHEDULE" ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="wa-ws-date">Ngày áp dụng *</Label>
                  <Input
                    id="wa-ws-date"
                    className="mt-1 min-h-11"
                    type="date"
                    required
                    value={workDate}
                    onChange={(event) => setWorkDate(event.target.value)}
                  />
                </div>
                <div>
                  <Label>Ca hiện tại</Label>
                  <div className="mt-1 flex min-h-11 items-center rounded-xl border border-border bg-canvas/60 px-3 text-sm text-ink-muted">
                    {suggestions?.workScheduleName
                      ? `${suggestions.workScheduleName}${
                          suggestions.startTime && suggestions.endTime
                            ? ` (${suggestions.startTime}–${suggestions.endTime})`
                            : ""
                        }`
                      : "Chưa có lịch ca"}
                  </div>
                </div>
              </div>

              <div>
                <Label htmlFor="wa-ws-schedule">Ca muốn đổi sang *</Label>
                <Select
                  id="wa-ws-schedule"
                  className="mt-1 min-h-11"
                  value={workScheduleId}
                  onChange={(event) => {
                    manualScheduleRef.current = true;
                    setWorkScheduleId(event.target.value);
                  }}
                >
                  <option value="">— Chọn ca muốn đổi sang —</option>
                  {(schedules ?? []).map((schedule) => (
                    <option key={schedule.id} value={schedule.id}>
                      {schedule.name} · {schedule.startTime}–{schedule.endTime}
                      {schedule.secondStartTime && schedule.secondEndTime
                        ? ` · ${schedule.secondStartTime}–${schedule.secondEndTime}`
                        : ""}
                    </option>
                  ))}
                </Select>
              </div>

              {scheduleIsSplit ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="wa-ws-branch1">Chi nhánh ca 1 *</Label>
                    <Select
                      id="wa-ws-branch1"
                      className="mt-1 min-h-11"
                      value={branchId}
                      onChange={(event) => {
                        manualBranchRef.current = true;
                        setBranchId(event.target.value);
                      }}
                    >
                      <option value="">— Chọn chi nhánh ca 1 —</option>
                      {(branches ?? []).map((branch) => (
                        <option key={branch.id} value={branch.id}>
                          {branch.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="wa-ws-branch2">Chi nhánh ca 2 *</Label>
                    <Select
                      id="wa-ws-branch2"
                      className="mt-1 min-h-11"
                      value={secondBranchId}
                      onChange={(event) => {
                        manualSecondBranchRef.current = true;
                        setSecondBranchId(event.target.value);
                      }}
                    >
                      <option value="">— Chọn chi nhánh ca 2 —</option>
                      {(branches ?? []).map((branch) => (
                        <option key={branch.id} value={branch.id}>
                          {branch.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              ) : (
                <div>
                  <Label htmlFor="wa-ws-branch">Chi nhánh làm việc *</Label>
                  <Select
                    id="wa-ws-branch"
                    className="mt-1 min-h-11"
                    value={branchId}
                    onChange={(event) => {
                      manualBranchRef.current = true;
                      setBranchId(event.target.value);
                    }}
                  >
                    <option value="">— Chọn chi nhánh —</option>
                    {(branches ?? []).map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </div>
          ) : null}

          {/* 2.3 XIN ĐI MUỘN (LATE_ARRIVAL) */}
          {attendanceType === "LATE_ARRIVAL" ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="wa-late-date">Ngày áp dụng *</Label>
                  <Input
                    id="wa-late-date"
                    className="mt-1 min-h-11"
                    type="date"
                    required
                    value={workDate}
                    onChange={(event) => setWorkDate(event.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="wa-late-time">Giờ dự kiến đến *</Label>
                  <TimeInput
                    id="wa-late-time"
                    aria-label="Giờ dự kiến đến"
                    showSeconds={false}
                    required
                    className="mt-1 h-11"
                    value={lateArrivalTime}
                    onChange={setLateArrivalTime}
                  />
                </div>
              </div>
              {suggestions?.workScheduleName && suggestions.startTime ? (
                <p className="rounded-xl border border-border bg-canvas/70 px-3 py-2 text-xs text-ink-muted">
                  Ca của bạn: {suggestions.workScheduleName} · Bắt đầu{" "}
                  {suggestions.startTime}
                  {lateDiffMinutes !== null
                    ? ` (muộn dự kiến ~${lateDiffMinutes} phút)`
                    : ""}
                </p>
              ) : null}
            </div>
          ) : null}

          {/* 2.4 LÀM THÊM GIỜ (OVERTIME) */}
          {attendanceType === "OVERTIME" ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="wa-ot-date">Ngày làm thêm *</Label>
                  <Input
                    id="wa-ot-date"
                    className="mt-1 min-h-11"
                    type="date"
                    required
                    max={today}
                    value={workDate}
                    onChange={(event) => setWorkDate(event.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="wa-ot-minutes">Số phút làm thêm *</Label>
                  <Input
                    id="wa-ot-minutes"
                    className="mt-1 min-h-11"
                    type="number"
                    min={1}
                    max={1440}
                    step={1}
                    required
                    placeholder="VD: 60"
                    value={overtimeMinutes}
                    onChange={(event) => setOvertimeMinutes(event.target.value)}
                  />
                </div>
              </div>
              {dayRecord?.checkOutAt ? (
                <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  Đã chấm ra lúc{" "}
                  {formatVnTime(dayRecord.checkOutAt, { seconds: false })}
                  {suggestions?.endTime
                    ? ` · Ca kết thúc ${suggestions.endTime}`
                    : ""}
                </p>
              ) : (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Cần có lượt check-out trong ngày mới gửi được phiếu làm thêm.
                </p>
              )}
            </div>
          ) : null}

          {!isLeaveMode &&
          (attendanceType === "MISSED_PUNCH" ||
            attendanceType === "OVERTIME") &&
          workDate > today ? (
            <p className="text-xs text-rose-600">
              Ngày áp dụng cho loại phiếu này không được sau ngày hôm nay.
            </p>
          ) : null}

          {/* LÝ DO CHUNG */}
          <div>
            <Label htmlFor="wa-reason">{reasonLabel}</Label>
            <Textarea
              id="wa-reason"
              className="mt-1 min-h-24"
              minLength={isLeaveMode ? 3 : 5}
              maxLength={1000}
              required
              placeholder={reasonPlaceholder}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>

          {/* ẢNH / TỆP MINH CHỨNG */}
          <div className="space-y-2">
            <Label>
              {isLeaveMode && selectedLeaveType?.requiresDoc
                ? "Giấy tờ / Ảnh chứng minh * (tối đa 5 ảnh)"
                : "Ảnh minh chứng (tùy chọn, tối đa 5 ảnh)"}
            </Label>
            <div className="flex flex-wrap gap-2">
              {!hideCameraCapture ? (
                <Button
                  asChild
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={evidencePhotos.length >= 5}
                >
                  <label className="cursor-pointer">
                    <Camera className="size-4" /> Chụp ảnh
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="sr-only"
                      disabled={evidencePhotos.length >= 5}
                      onChange={(event) => {
                        const files = event.target.files;
                        event.target.value = "";
                        void addPhotos(files);
                      }}
                    />
                  </label>
                </Button>
              ) : null}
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
                    onChange={(event) => {
                      const files = event.target.files;
                      event.target.value = "";
                      void addPhotos(files);
                    }}
                  />
                </label>
              </Button>
              {isLeaveMode && selectedLeaveType?.requiresDoc ? (
                <Button
                  asChild
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={uploadingDoc}
                >
                  <label className="cursor-pointer">
                    <Upload className="size-4" />{" "}
                    {uploadingDoc
                      ? "Đang tải…"
                      : docKey
                        ? "Đổi tệp"
                        : "Tải tệp"}
                    <input
                      type="file"
                      accept=".pdf,image/*"
                      className="sr-only"
                      disabled={uploadingDoc}
                      onChange={(event) => {
                        const files = event.target.files;
                        event.target.value = "";
                        void handleUploadDoc(files);
                      }}
                    />
                  </label>
                </Button>
              ) : null}
            </div>

            {docKey ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                <span className="truncate">Đã tải tệp: {docName || docKey}</span>
                <button
                  type="button"
                  className="shrink-0 font-medium text-rose-600 hover:underline"
                  onClick={() => {
                    setDocKey(null);
                    setDocName("");
                  }}
                >
                  Xóa tệp
                </button>
              </div>
            ) : null}

            {evidencePhotos.length > 0 ? (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {evidencePhotos.map((photo, index) => (
                  <div
                    key={`${photo.slice(-16)}-${index}`}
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
                          current.filter((_, itemIndex) => itemIndex !== index),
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

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
            >
              Hủy
            </Button>
            <Button type="submit" disabled={isInvalid}>
              {pending ? "Đang gửi…" : "Gửi phiếu"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
