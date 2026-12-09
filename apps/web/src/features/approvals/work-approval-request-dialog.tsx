'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { ATTENDANCE_CORRECTION_TYPES, type AttendanceCorrectionType } from '@nexus/shared';
import { EvidencePhotoAddButton, EvidencePhotoGrid } from '@/components/shared/evidence-photo-grid';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { TimeInput } from '@/components/ui/time-input';
import {
  useAttendanceBranchOptions,
  useAttendanceList,
  useCreateAttendanceApprovalRequest,
  useCreateAttendanceCorrection,
  useManualAttendanceLocations,
  useManualAttendanceSuggestions,
  useManualAttendanceWorkSchedules,
} from '@/features/attendance/api';
import {
  ATTENDANCE_INCIDENT_LABELS,
  buildIncidentPrefillReason,
  isGpsAttendanceIncident,
  resetEmployeeIncidentCounters,
  type AttendanceIncidentAppliesTo,
  type AttendanceIncidentPrefill,
} from '@/features/attendance/incident-suggestion';
import { useEmployees } from '@/features/employees/api';
import {
  formatLeaveTypeName,
  uploadLeaveDoc,
  useCreateLeave,
  useLeaveBalances,
  useLeaveTypes,
} from '@/features/leave/api';
import { useAuthStore } from '@/stores/auth-store';
import { formatVnTime, vnIsoFromWorkDateAndTime, vnTodayIso } from '@/lib/vn-time';

export type WorkApprovalCategory = 'LEAVE' | 'ATTENDANCE' | 'EXCEPTION';

export type WorkApprovalAttendanceType =
  | 'MISSED_PUNCH'
  | 'WRONG_SCHEDULE'
  | 'LATE_ARRIVAL'
  | 'OVERTIME';

export type WorkApprovalLegacyExceptionType =
  | 'GPS_UNAVAILABLE'
  | 'GPS_PERMISSION_DENIED'
  | 'OUTSIDE_GEOFENCE'
  | 'CAMERA_PERMISSION_DENIED'
  | 'FACE_UNRECOGNIZED'
  | 'OTHER';

export type WorkApprovalDefaultType =
  | 'LEAVE'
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
  'MISSED_PUNCH',
  'WRONG_SCHEDULE',
  'LATE_ARRIVAL',
  'OVERTIME',
]);

function isCompleteTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

function timeToMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function inclusiveDays(fromDate: string, toDate: string): number {
  if (!fromDate || !toDate || fromDate > toDate) return 0;
  const start = new Date(`${fromDate}T12:00:00+07:00`);
  const end = new Date(`${toDate}T12:00:00+07:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  return Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
}

export function WorkApprovalRequestDialog({
  open,
  onOpenChange,
  defaultCategory,
  defaultType = 'MISSED_PUNCH',
  defaultDate,
  employeeId: lockedEmployeeId,
  incidentPrefill = null,
  onSuccess,
}: WorkApprovalRequestDialogProps) {
  const today = vnTodayIso();
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const user = useAuthStore((s) => s.user);
  const ownEmployeeId = user?.employeeId ?? '';

  const canCreateLeave = hasPermission('leave:create');
  const canReadLeave = hasPermission('leave:read');
  const canCreateAttendance = hasPermission('attendance:create');
  const canReadAttendance = hasPermission('attendance:read');
  const canReadEmployees = hasPermission('employee:read');
  const canApproveLeave = hasPermission('leave:approve');
  const canUpdateAttendance = hasPermission('attendance:update');
  const canReviewAttendance = hasPermission('attendance:review');

  const [selectedValue, setSelectedValue] = useState<string>('MISSED_PUNCH');
  const [pickedEmployeeId, setPickedEmployeeId] = useState<string>('');

  // Shared fields preserved across type switches
  const [workDate, setWorkDate] = useState<string>(defaultDate ?? today);
  const [endDate, setEndDate] = useState<string>(defaultDate ?? today);
  const [reason, setReason] = useState<string>('');
  const [evidencePhotos, setEvidencePhotos] = useState<string[]>([]);
  const [compressingPhotos, setCompressingPhotos] = useState(false);
  const [docKey, setDocKey] = useState<string | null>(null);
  const [docName, setDocName] = useState<string>('');
  const [uploadingDoc, setUploadingDoc] = useState(false);

  // Bù công & Đổi ca
  const [workScheduleId, setWorkScheduleId] = useState<string>('');
  const [branchId, setBranchId] = useState<string>('');
  const [secondBranchId, setSecondBranchId] = useState<string>('');
  const [showShift2, setShowShift2] = useState<boolean>(false);
  const [checkIn1, setCheckIn1] = useState<string>('');
  const [checkOut1, setCheckOut1] = useState<string>('');
  const [checkIn2, setCheckIn2] = useState<string>('');
  const [checkOut2, setCheckOut2] = useState<string>('');

  // Đi muộn / Làm thêm giờ (ca thủ công)
  const [lateArrivalTime, setLateArrivalTime] = useState<string>('');
  const [otShowShift2, setOtShowShift2] = useState<boolean>(false);
  const [otStart1, setOtStart1] = useState<string>('');
  const [otEnd1, setOtEnd1] = useState<string>('');
  const [otStart2, setOtStart2] = useState<string>('');
  const [otEnd2, setOtEnd2] = useState<string>('');
  const [submitError, setSubmitError] = useState<string>('');

  // Chế độ đơn sự cố chấm công điền sẵn (chỉ mở từ gợi ý sau 3 lần lỗi)
  const [incidentAppliesTo, setIncidentAppliesTo] =
    useState<AttendanceIncidentAppliesTo>('CHECK_IN');
  const [incidentTime, setIncidentTime] = useState<string>('');
  const [incidentBranchLocationId, setIncidentBranchLocationId] = useState<string>('');

  // Track whether user manually changed suggested schedule/branch in this form session
  const manualScheduleRef = useRef(false);
  const manualBranchRef = useRef(false);
  const manualSecondBranchRef = useRef(false);
  const manualShift2Ref = useRef(false);
  const manualOtShift2Ref = useRef(false);
  const manualIncidentLocationRef = useRef(false);
  const manualLateArrivalRef = useRef(false);
  const manualOtTimesKeyRef = useRef<string>('');
  const manualPunchTimesKeyRef = useRef<string>('');
  const manualEditedPunchesRef = useRef({
    in1: false,
    out1: false,
    in2: false,
    out2: false,
  });
  const submittingRef = useRef(false);

  const isIncidentMode = Boolean(incidentPrefill);
  const isLeaveMode =
    !isIncidentMode && (selectedValue === 'LEAVE' || selectedValue.startsWith('LEAVE:'));
  const selectedLeaveTypeId =
    !isIncidentMode && selectedValue.startsWith('LEAVE:')
      ? selectedValue.slice('LEAVE:'.length)
      : '';
  const attendanceType: WorkApprovalAttendanceType | null =
    isIncidentMode || isLeaveMode
      ? null
      : MANUAL_ATTENDANCE_TYPES.has(selectedValue as WorkApprovalAttendanceType)
        ? (selectedValue as WorkApprovalAttendanceType)
        : 'MISSED_PUNCH';

  const canPickEmployee = Boolean(
    !isIncidentMode &&
      !lockedEmployeeId &&
      canReadEmployees &&
      (isLeaveMode
        ? canApproveLeave
        : attendanceType === 'MISSED_PUNCH'
          ? canUpdateAttendance || canReviewAttendance
          : canUpdateAttendance),
  );

  const targetEmployeeId = isIncidentMode
    ? incidentPrefill?.targetEmployeeId || lockedEmployeeId || ownEmployeeId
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
    open && isLeaveMode && (canCreateLeave || canReadLeave) ? targetEmployeeId : '',
  );
  const { data: schedules } = useManualAttendanceWorkSchedules(
    open && canCreateAttendance && canReadAttendance,
  );
  const { data: branches } = useAttendanceBranchOptions(
    open && canCreateAttendance && canReadAttendance,
  );
  const { data: manualLocations, isLoading: manualLocationsLoading } = useManualAttendanceLocations(
    targetEmployeeId,
    open && isIncidentMode && canCreateAttendance && Boolean(targetEmployeeId),
  );
  const { data: suggestions, isFetching: suggestionsFetching } = useManualAttendanceSuggestions(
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
    open && !isLeaveMode && canReadAttendance && Boolean(workDate) && Boolean(targetEmployeeId),
  );
  const { data: employees } = useEmployees(
    { pageSize: 100, sortBy: 'fullName', sortOrder: 'asc' },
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
          !item.id.startsWith('scheduled:'),
      ),
    [dayRecords, targetEmployeeId],
  );
  const scheduledDayRow = useMemo(
    () => dayRecords?.find((item) => item.employee.id === targetEmployeeId),
    [dayRecords, targetEmployeeId],
  );
  const hasExistingSession2 = Boolean(
    dayRecord?.sessions?.some((session) => session.sequence === 2),
  );
  const sortedDaySessions = useMemo(
    () => [...(dayRecord?.sessions ?? [])].sort((left, right) => left.sequence - right.sequence),
    [dayRecord?.sessions],
  );
  const actualPunches = useMemo(() => {
    const s1 = sortedDaySessions.find((s) => s.sequence === 1) ?? sortedDaySessions[0];
    const s2 =
      sortedDaySessions.find((s) => s.sequence === 2) ??
      (sortedDaySessions.length >= 2 ? sortedDaySessions[1] : undefined);
    const in1 = s1?.checkInAt
      ? formatVnTime(s1.checkInAt, { seconds: false })
      : dayRecord?.checkInAt
        ? formatVnTime(dayRecord.checkInAt, { seconds: false })
        : '';
    const out1 = s1?.checkOutAt
      ? formatVnTime(s1.checkOutAt, { seconds: false })
      : !s2 && dayRecord?.checkOutAt
        ? formatVnTime(dayRecord.checkOutAt, { seconds: false })
        : '';
    const in2 = s2?.checkInAt ? formatVnTime(s2.checkInAt, { seconds: false }) : '';
    const out2 = s2?.checkOutAt ? formatVnTime(s2.checkOutAt, { seconds: false }) : '';
    return {
      in1,
      out1,
      in2,
      out2,
      hasShift2: Boolean(s2 || in2 || out2),
    };
  }, [dayRecord?.checkInAt, dayRecord?.checkOutAt, sortedDaySessions]);
  const overtimeHasTwoShifts = otShowShift2;

  const selectedLeaveType = useMemo(
    () => leaveTypes?.find((item) => item.id === selectedLeaveTypeId),
    [leaveTypes, selectedLeaveTypeId],
  );

  const selectedLeaveBalance = useMemo(() => {
    if (!selectedLeaveType || !leaveBalances?.length) return undefined;
    const targetYear = Number(workDate.slice(0, 4)) || new Date().getFullYear();
    return (
      leaveBalances.find((b) => b.leaveType.id === selectedLeaveType.id && b.year === targetYear) ??
      leaveBalances.find((b) => b.leaveType.id === selectedLeaveType.id)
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
    manualOtShift2Ref.current = false;
    manualIncidentLocationRef.current = false;
    manualLateArrivalRef.current = false;
    manualOtTimesKeyRef.current = '';
    manualPunchTimesKeyRef.current = '';
    manualEditedPunchesRef.current = {
      in1: false,
      out1: false,
      in2: false,
      out2: false,
    };
    setSubmitError('');

    if (incidentPrefill) {
      const prefillDate = incidentPrefill.workDate || vnTodayIso();
      setWorkDate(prefillDate);
      setEndDate(prefillDate);
      setIncidentAppliesTo(incidentPrefill.appliesTo);
      setIncidentTime(incidentPrefill.occurredTime || '');
      setWorkScheduleId(incidentPrefill.workScheduleId ?? '');
      setBranchId(incidentPrefill.branchId ?? '');
      setSecondBranchId('');
      setIncidentBranchLocationId(incidentPrefill.branchLocationId ?? '');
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
          incidentPrefill.exceptionType !== 'CAMERA_PERMISSION_DENIED'
          ? [incidentPrefill.initialEvidencePhoto]
          : [],
      );
      setDocKey(null);
      setDocName('');
      setCheckIn1('');
      setCheckOut1('');
      setCheckIn2('');
      setCheckOut2('');
      setLateArrivalTime('');
      setOtStart1('');
      setOtEnd1('');
      setOtStart2('');
      setOtEnd2('');
      setPickedEmployeeId(incidentPrefill.targetEmployeeId ?? lockedEmployeeId ?? ownEmployeeId);
      return;
    }

    const initialDate = defaultDate ?? vnTodayIso();
    setWorkDate(initialDate);
    setEndDate(initialDate);
    setReason('');
    setEvidencePhotos([]);
    setDocKey(null);
    setDocName('');
    setCheckIn1('');
    setCheckOut1('');
    setCheckIn2('');
    setCheckOut2('');
    setLateArrivalTime('');
    setOtStart1('');
    setOtEnd1('');
    setOtStart2('');
    setOtEnd2('');
    setIncidentAppliesTo('CHECK_IN');
    setIncidentTime('');
    setIncidentBranchLocationId('');
    setPickedEmployeeId(lockedEmployeeId ?? ownEmployeeId);

    // Resolve initial type
    if (defaultType.startsWith('LEAVE:') && canCreateLeave) {
      setSelectedValue(defaultType);
    } else if ((defaultType === 'LEAVE' || defaultCategory === 'LEAVE') && canCreateLeave) {
      setSelectedValue('LEAVE');
    } else if (canCreateAttendance) {
      const nextAttendanceType = MANUAL_ATTENDANCE_TYPES.has(
        defaultType as WorkApprovalAttendanceType,
      )
        ? (defaultType as WorkApprovalAttendanceType)
        : 'MISSED_PUNCH';
      setSelectedValue(nextAttendanceType);
    } else if (canCreateLeave) {
      setSelectedValue('LEAVE');
    } else {
      setSelectedValue('MISSED_PUNCH');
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
    if (!open || isIncidentMode || selectedValue !== 'LEAVE' || !leaveTypes?.length) return;
    setSelectedValue(`LEAVE:${leaveTypes[0].id}`);
  }, [isIncidentMode, leaveTypes, open, selectedValue]);

  // Reset manual overrides only when switching employee (preserve user manual edits across workDate changes)
  useEffect(() => {
    if (!open) return;
    manualScheduleRef.current = false;
    manualBranchRef.current = false;
    manualSecondBranchRef.current = false;
    manualShift2Ref.current = false;
    manualOtShift2Ref.current = false;
    manualIncidentLocationRef.current = false;
    manualLateArrivalRef.current = false;
    manualOtTimesKeyRef.current = '';
    manualPunchTimesKeyRef.current = '';
    manualEditedPunchesRef.current = {
      in1: false,
      out1: false,
      in2: false,
      out2: false,
    };
  }, [open, targetEmployeeId]);

  // Auto-prefill recorded punches on workDate so employee only fills missing punches
  useEffect(() => {
    if (!open || isLeaveMode || isIncidentMode) return;
    const dateKey = `${targetEmployeeId}:${workDate}:${dayRecord?.id ?? 'none'}:${actualPunches.in1}:${actualPunches.out1}:${actualPunches.in2}:${actualPunches.out2}`;
    if (manualPunchTimesKeyRef.current === dateKey) return;
    const prevPrefix = `${targetEmployeeId}:${workDate}:`;
    if (!manualPunchTimesKeyRef.current.startsWith(prevPrefix)) {
      manualEditedPunchesRef.current = {
        in1: false,
        out1: false,
        in2: false,
        out2: false,
      };
      manualLateArrivalRef.current = false;
    }
    manualPunchTimesKeyRef.current = dateKey;
    if (!manualEditedPunchesRef.current.in1) setCheckIn1(actualPunches.in1);
    if (!manualEditedPunchesRef.current.out1) setCheckOut1(actualPunches.out1);
    if (!manualEditedPunchesRef.current.in2) setCheckIn2(actualPunches.in2);
    if (!manualEditedPunchesRef.current.out2) setCheckOut2(actualPunches.out2);
    if (!manualLateArrivalRef.current) setLateArrivalTime(actualPunches.in1);
  }, [
    actualPunches.in1,
    actualPunches.in2,
    actualPunches.out1,
    actualPunches.out2,
    dayRecord?.id,
    isIncidentMode,
    isLeaveMode,
    open,
    targetEmployeeId,
    workDate,
  ]);

  // Auto-prefill manual shift times from actual punches on selected workDate for OVERTIME
  useEffect(() => {
    if (!open || attendanceType !== 'OVERTIME') return;
    if (!manualOtShift2Ref.current) {
      setOtShowShift2(sortedDaySessions.length >= 2 || Boolean(effectiveSplitShift));
    }
    const dateKey = `${targetEmployeeId}:${workDate}:${dayRecord?.id ?? 'none'}:${sortedDaySessions.length}:${actualPunches.in1}:${actualPunches.out1}`;
    if (manualOtTimesKeyRef.current === dateKey) return;
    manualOtTimesKeyRef.current = dateKey;
    setOtStart1(actualPunches.in1);
    setOtEnd1(actualPunches.out1);
    setOtStart2(actualPunches.in2);
    setOtEnd2(actualPunches.out2);
  }, [
    actualPunches.in1,
    actualPunches.in2,
    actualPunches.out1,
    actualPunches.out2,
    attendanceType,
    dayRecord?.id,
    effectiveSplitShift,
    open,
    sortedDaySessions.length,
    targetEmployeeId,
    workDate,
  ]);

  // Apply actual attendance record + backend manual-suggestions?workDate=... for schedule, branch, and secondBranch
  useEffect(() => {
    if (!open || isLeaveMode) return;
    if (suggestionsFetching && !suggestions && !incidentPrefill && !dayRecord && !scheduledDayRow) {
      return;
    }

    const actualScheduleName =
      dayRecord?.manualWorkScheduleName ??
      dayRecord?.workScheduleName ??
      scheduledDayRow?.manualWorkScheduleName ??
      scheduledDayRow?.workScheduleName ??
      '';
    const byActualScheduleId = actualScheduleName
      ? (schedules?.find((schedule) => schedule.name === actualScheduleName)?.id ?? '')
      : '';

    const actualBranchName =
      dayRecord?.attendanceBranchName ?? scheduledDayRow?.attendanceBranchName ?? '';
    const byActualBranchId = actualBranchName
      ? (branches?.find((branch) => branch.name === actualBranchName)?.id ?? '')
      : '';

    if (!manualScheduleRef.current) {
      const nextScheduleId =
        incidentPrefill?.workScheduleId ||
        byActualScheduleId ||
        suggestions?.workScheduleId ||
        schedules?.[0]?.id ||
        '';
      if (nextScheduleId) setWorkScheduleId(nextScheduleId);
    }
    if (!manualBranchRef.current) {
      const nextBranchId =
        incidentPrefill?.branchId ||
        byActualBranchId ||
        suggestions?.branchId ||
        branches?.[0]?.id ||
        '';
      if (nextBranchId) {
        setBranchId(nextBranchId);
      }
    }
    if (!isIncidentMode && !manualSecondBranchRef.current) {
      const fallbackBranchId = byActualBranchId || suggestions?.branchId || branches?.[0]?.id || '';
      const nextSecondBranchId = suggestions?.secondBranchId ?? fallbackBranchId;
      if (nextSecondBranchId) {
        setSecondBranchId(nextSecondBranchId);
      }
    }
  }, [
    branches,
    dayRecord,
    incidentPrefill,
    isIncidentMode,
    isLeaveMode,
    open,
    scheduledDayRow,
    schedules,
    suggestions,
    suggestionsFetching,
  ]);

  // Auto-resolve branchLocationId for prefilled incident mode
  useEffect(() => {
    if (!open || !isIncidentMode || manualIncidentLocationRef.current) return;
    const locations = manualLocations ?? [];
    const byPrefillLocation = incidentPrefill?.branchLocationId
      ? (locations.find((loc) => loc.id === incidentPrefill.branchLocationId)?.id ??
        incidentPrefill.branchLocationId)
      : '';
    const byPrefillBranch = incidentPrefill?.branchId
      ? (locations.find((loc) => loc.branchId === incidentPrefill.branchId)?.id ?? '')
      : '';
    const bySuggestionLocation = suggestions?.branchLocationId ?? '';
    const bySuggestionBranch = suggestions?.branchId
      ? (locations.find((loc) => loc.branchId === suggestions.branchId)?.id ?? '')
      : '';
    const nextLocationId =
      byPrefillLocation ||
      byPrefillBranch ||
      bySuggestionLocation ||
      bySuggestionBranch ||
      locations[0]?.id ||
      '';
    if (nextLocationId) {
      setIncidentBranchLocationId(nextLocationId);
    }
  }, [incidentPrefill, isIncidentMode, manualLocations, open, suggestions]);

  // Auto-open Shift 2 block when suggested or selected schedule is split-shift unless manually toggled
  useEffect(() => {
    if (!open || attendanceType !== 'MISSED_PUNCH') return;
    if (manualShift2Ref.current) return;
    if (effectiveSplitShift || hasExistingSession2) {
      setShowShift2(true);
    } else {
      setShowShift2(false);
      setCheckIn2('');
      setCheckOut2('');
    }
  }, [attendanceType, effectiveSplitShift, hasExistingSession2, open]);

  // Keep endDate >= workDate when workDate advances
  useEffect(() => {
    if (isLeaveMode && workDate && (!endDate || endDate < workDate)) {
      setEndDate(workDate);
    }
  }, [endDate, isLeaveMode, workDate]);

  const handleUploadDoc = async (files: File[] | FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setUploadingDoc(true);
    try {
      const key = await uploadLeaveDoc(file);
      setDocKey(key);
      setDocName(file.name);
      toast.success('Đã tải tệp minh chứng');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không thể tải tệp lên');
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
    isLeaveMode && leaveRemaining !== null && leaveDays > 0 && leaveDays > leaveRemaining,
  );

  const missedPunchTimeError = useMemo(() => {
    if (attendanceType !== 'MISSED_PUNCH') return '';
    if (!isCompleteTime(checkIn1) || !isCompleteTime(checkOut1)) {
      return 'Cần nhập đủ giờ In 1 và giờ Out 1 (HH:mm).';
    }
    if (timeToMinutes(checkOut1) <= timeToMinutes(checkIn1)) {
      return 'Giờ Out ca 1 phải sau giờ In ca 1.';
    }
    if (showShift2) {
      if (!isCompleteTime(checkIn2) || !isCompleteTime(checkOut2)) {
        return 'Cần nhập đủ giờ In 2 và giờ Out 2 (HH:mm).';
      }
      if (timeToMinutes(checkOut2) <= timeToMinutes(checkIn2)) {
        return 'Giờ Out ca 2 phải sau giờ In ca 2.';
      }
      if (timeToMinutes(checkIn2) < timeToMinutes(checkOut1)) {
        return 'Giờ In ca 2 không được trước giờ Out ca 1.';
      }
    }
    return '';
  }, [attendanceType, checkIn1, checkIn2, checkOut1, checkOut2, showShift2]);

  const hasMissedPunchTime = Boolean(
    isCompleteTime(checkIn1) &&
      isCompleteTime(checkOut1) &&
      (!showShift2 || (isCompleteTime(checkIn2) && isCompleteTime(checkOut2))),
  );

  const missingPunchSupplementState = useMemo(() => {
    if (attendanceType !== 'WRONG_SCHEDULE' && attendanceType !== 'LATE_ARRIVAL') {
      return {
        needsShift1: false,
        needsShift2: false,
        error: '',
      };
    }
    if (!workDate || workDate > today) {
      return {
        needsShift1: false,
        needsShift2: false,
        error: '',
      };
    }
    const nowHm = formatVnTime(new Date(), { seconds: false });
    const schedEnd1 =
      (attendanceType === 'WRONG_SCHEDULE' ? selectedSchedule?.endTime : undefined) ??
      suggestions?.endTime ??
      selectedSchedule?.endTime ??
      '';
    const schedEnd2 =
      (attendanceType === 'WRONG_SCHEDULE' ? selectedSchedule?.secondEndTime : undefined) ??
      suggestions?.secondEndTime ??
      selectedSchedule?.secondEndTime ??
      '';
    const isPastDate = workDate < today;
    const isTodayDate = workDate === today;
    const shift1EndedToday = Boolean(
      isTodayDate &&
        isCompleteTime(schedEnd1) &&
        isCompleteTime(nowHm) &&
        timeToMinutes(nowHm) > timeToMinutes(schedEnd1),
    );
    const shift2EndedToday = Boolean(
      isTodayDate &&
        isCompleteTime(schedEnd2) &&
        isCompleteTime(nowHm) &&
        timeToMinutes(nowHm) > timeToMinutes(schedEnd2),
    );
    const hasTwoShifts =
      attendanceType === 'WRONG_SCHEDULE'
        ? scheduleIsSplit || actualPunches.hasShift2
        : effectiveSplitShift || actualPunches.hasShift2;

    const needsShift1 =
      (isPastDate || shift1EndedToday || (!actualPunches.in1 && Boolean(actualPunches.out1))) &&
      (!actualPunches.in1 || !actualPunches.out1);
    const needsShift2 =
      hasTwoShifts &&
      (isPastDate ||
        shift2EndedToday ||
        Boolean(actualPunches.in2) !== Boolean(actualPunches.out2)) &&
      (!actualPunches.in2 || !actualPunches.out2);

    let error = '';
    if (needsShift1) {
      const effIn1 =
        attendanceType === 'LATE_ARRIVAL' && !isCompleteTime(checkIn1) ? lateArrivalTime : checkIn1;
      if (!isCompleteTime(effIn1) || !isCompleteTime(checkOut1)) {
        error = 'Chấm thiếu: cần nhập đủ giờ In và giờ Out (HH:mm).';
      } else if (timeToMinutes(checkOut1) <= timeToMinutes(effIn1)) {
        error = 'Giờ Out phải sau giờ In.';
      }
    }
    if (!error && needsShift2) {
      if (!isCompleteTime(checkIn2) || !isCompleteTime(checkOut2)) {
        error = 'Chấm thiếu ca 2: cần nhập đủ giờ In 2 và giờ Out 2 (HH:mm).';
      } else if (timeToMinutes(checkOut2) <= timeToMinutes(checkIn2)) {
        error = 'Giờ Out ca 2 phải sau giờ In ca 2.';
      } else {
        const refOut1 = isCompleteTime(checkOut1) ? checkOut1 : actualPunches.out1;
        if (isCompleteTime(refOut1) && timeToMinutes(checkIn2) < timeToMinutes(refOut1)) {
          error = 'Giờ In ca 2 không được trước giờ Out ca 1.';
        }
      }
    }
    return { needsShift1, needsShift2, error };
  }, [
    actualPunches.hasShift2,
    actualPunches.in1,
    actualPunches.in2,
    actualPunches.out1,
    actualPunches.out2,
    attendanceType,
    checkIn1,
    checkIn2,
    checkOut1,
    checkOut2,
    effectiveSplitShift,
    lateArrivalTime,
    scheduleIsSplit,
    selectedSchedule?.endTime,
    selectedSchedule?.secondEndTime,
    suggestions?.endTime,
    suggestions?.secondEndTime,
    today,
    workDate,
  ]);

  const overtimeTimeError = useMemo(() => {
    if (attendanceType !== 'OVERTIME') return '';
    const requiredFields = overtimeHasTwoShifts
      ? [otStart1, otEnd1, otStart2, otEnd2]
      : [otStart1, otEnd1];
    if (requiredFields.some((v) => !isCompleteTime(v))) {
      return overtimeHasTwoShifts
        ? 'Vui lòng điền đủ giờ In và Out cho cả Ca 1 và Ca 2.'
        : 'Vui lòng điền đủ giờ In và Out (HH:mm).';
    }
    if (timeToMinutes(otEnd1) <= timeToMinutes(otStart1)) {
      return overtimeHasTwoShifts
        ? 'Giờ Out Ca 1 phải sau giờ In Ca 1.'
        : 'Giờ Out phải sau giờ In.';
    }
    if (overtimeHasTwoShifts) {
      if (timeToMinutes(otEnd2) <= timeToMinutes(otStart2)) {
        return 'Giờ Out Ca 2 phải sau giờ In Ca 2.';
      }
      if (timeToMinutes(otStart2) < timeToMinutes(otEnd1)) {
        return 'Giờ In Ca 2 không được trước giờ Out Ca 1.';
      }
    }
    return '';
  }, [attendanceType, otEnd1, otEnd2, otStart1, otStart2, overtimeHasTwoShifts]);

  const lateDiffMinutes = useMemo(() => {
    if (
      attendanceType !== 'LATE_ARRIVAL' ||
      !suggestions?.startTime ||
      !isCompleteTime(lateArrivalTime) ||
      !isCompleteTime(suggestions.startTime)
    ) {
      return null;
    }
    const diff = timeToMinutes(lateArrivalTime) - timeToMinutes(suggestions.startTime);
    return diff > 0 ? diff : null;
  }, [attendanceType, lateArrivalTime, suggestions?.startTime]);

  const pending =
    createLeave.isPending ||
    createCorrection.isPending ||
    createApproval.isPending ||
    compressingPhotos ||
    uploadingDoc;

  const isInvalid = useMemo(() => {
    if (pending || !targetEmployeeId || !workDate) return true;
    const trimmedReason = reason.trim();

    if (isIncidentMode && incidentPrefill) {
      if (trimmedReason.length < 5 || trimmedReason.length > 1000) return true;
      if (workDate > today) return true;
      if (!isCompleteTime(incidentTime)) return true;
      if (isGpsAttendanceIncident(incidentPrefill.exceptionType) && !incidentBranchLocationId) {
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
    if (evidencePhotos.length < 1) return true;

    if (attendanceType === 'MISSED_PUNCH') {
      if (workDate > today) return true;
      if (!workScheduleId || !branchId) return true;
      if (!hasMissedPunchTime || missedPunchTimeError) return true;
      return false;
    }

    if (attendanceType === 'WRONG_SCHEDULE') {
      if (!workScheduleId || !branchId) return true;
      if (scheduleIsSplit && !secondBranchId) return true;
      if (missingPunchSupplementState.error) return true;
      return false;
    }

    if (attendanceType === 'LATE_ARRIVAL') {
      if (!workScheduleId || !branchId) return true;
      if (!isCompleteTime(lateArrivalTime)) return true;
      if (missingPunchSupplementState.error) return true;
      return false;
    }

    if (attendanceType === 'OVERTIME') {
      if (!workScheduleId || !branchId) return true;
      return workDate > today || Boolean(overtimeTimeError);
    }

    return true;
  }, [
    attendanceType,
    branchId,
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
    missingPunchSupplementState.error,
    overtimeTimeError,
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
    setSubmitError('');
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
          action: 'REVIEW',
          exceptionType: incidentPrefill.exceptionType,
          appliesTo: incidentAppliesTo,
          ...(workScheduleId ? { workScheduleId } : {}),
          ...(incidentBranchLocationId ? { branchLocationId: incidentBranchLocationId } : {}),
          ...(incidentPrefill.exceptionType === 'FACE_UNRECOGNIZED'
            ? {
                targetEmployeeId: incidentPrefill.targetEmployeeId ?? targetEmployeeId,
              }
            : {}),
          ...(incidentAppliesTo === 'CHECK_IN' && proposedIso
            ? { proposedCheckIn: proposedIso }
            : {}),
          ...(incidentAppliesTo === 'CHECK_OUT' && proposedIso
            ? { proposedCheckOut: proposedIso }
            : {}),
          ...(incidentPrefill.lat !== undefined ? { lat: incidentPrefill.lat } : {}),
          ...(incidentPrefill.lng !== undefined ? { lng: incidentPrefill.lng } : {}),
          ...(incidentPrefill.accuracyMeters !== undefined
            ? { accuracyMeters: incidentPrefill.accuracyMeters }
            : {}),
          note: trimmedReason,
          ...(evidencePhotos.length ? { evidencePhotos } : {}),
        });
        resetEmployeeIncidentCounters(targetEmployeeId, workDate, incidentPrefill.exceptionType);
      } else if (isLeaveMode && selectedLeaveType) {
        await createLeave.mutateAsync({
          ...(canPickEmployee && targetEmployeeId ? { employeeId: targetEmployeeId } : {}),
          leaveTypeId: selectedLeaveType.id,
          startDate: workDate,
          endDate,
          reason: trimmedReason,
          ...(docKey ? { documentUrl: docKey } : {}),
          ...(evidencePhotos.length ? { evidencePhotos } : {}),
        });
      } else if (attendanceType === 'MISSED_PUNCH') {
        const defaultCorrectionType: AttendanceCorrectionType = ATTENDANCE_CORRECTION_TYPES[0];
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
                proposedCheckOut2: vnIsoFromWorkDateAndTime(workDate, checkOut2),
              }
            : {}),
          reason: trimmedReason,
          ...(evidencePhotos.length ? { evidencePhotos } : {}),
        });
      } else if (attendanceType === 'WRONG_SCHEDULE') {
        await createApproval.mutateAsync({
          employeeId: targetEmployeeId,
          ...(dayRecord ? { attendanceId: dayRecord.id } : {}),
          workDate,
          action: 'REVIEW',
          exceptionType: 'WRONG_SCHEDULE',
          workScheduleId,
          workScheduleBranchIds: scheduleIsSplit ? [branchId, secondBranchId] : [branchId],
          ...(missingPunchSupplementState.needsShift1 && isCompleteTime(checkIn1)
            ? { proposedCheckIn: vnIsoFromWorkDateAndTime(workDate, checkIn1) }
            : {}),
          ...(missingPunchSupplementState.needsShift1 && isCompleteTime(checkOut1)
            ? {
                proposedCheckOut: vnIsoFromWorkDateAndTime(workDate, checkOut1),
              }
            : {}),
          ...(missingPunchSupplementState.needsShift2 && isCompleteTime(checkIn2)
            ? {
                proposedCheckIn2: vnIsoFromWorkDateAndTime(workDate, checkIn2),
              }
            : {}),
          ...(missingPunchSupplementState.needsShift2 && isCompleteTime(checkOut2)
            ? {
                proposedCheckOut2: vnIsoFromWorkDateAndTime(workDate, checkOut2),
              }
            : {}),
          note: trimmedReason,
          evidencePhotos,
        });
      } else if (attendanceType === 'LATE_ARRIVAL') {
        const effectiveLateIn =
          missingPunchSupplementState.needsShift1 && isCompleteTime(checkIn1)
            ? checkIn1
            : lateArrivalTime;
        await createApproval.mutateAsync({
          employeeId: targetEmployeeId,
          ...(dayRecord ? { attendanceId: dayRecord.id } : {}),
          workDate,
          action: 'REVIEW',
          exceptionType: 'LATE_ARRIVAL',
          workScheduleId,
          workScheduleBranchIds:
            scheduleIsSplit && secondBranchId ? [branchId, secondBranchId] : [branchId],
          proposedCheckIn: vnIsoFromWorkDateAndTime(workDate, effectiveLateIn),
          ...(missingPunchSupplementState.needsShift1 && isCompleteTime(checkOut1)
            ? {
                proposedCheckOut: vnIsoFromWorkDateAndTime(workDate, checkOut1),
              }
            : {}),
          ...(missingPunchSupplementState.needsShift2 && isCompleteTime(checkIn2)
            ? {
                proposedCheckIn2: vnIsoFromWorkDateAndTime(workDate, checkIn2),
              }
            : {}),
          ...(missingPunchSupplementState.needsShift2 && isCompleteTime(checkOut2)
            ? {
                proposedCheckOut2: vnIsoFromWorkDateAndTime(workDate, checkOut2),
              }
            : {}),
          note: trimmedReason,
          evidencePhotos,
        });
      } else if (attendanceType === 'OVERTIME') {
        const otMissingShift1 = !actualPunches.in1 || !actualPunches.out1;
        const otMissingShift2 = overtimeHasTwoShifts && (!actualPunches.in2 || !actualPunches.out2);
        await createApproval.mutateAsync({
          employeeId: targetEmployeeId,
          ...(dayRecord ? { attendanceId: dayRecord.id } : {}),
          workDate,
          action: 'REVIEW',
          exceptionType: 'OVERTIME',
          workScheduleId,
          workScheduleBranchIds:
            overtimeHasTwoShifts && secondBranchId ? [branchId, secondBranchId] : [branchId],
          manualScheduleTimes: {
            startTime: otStart1.trim(),
            endTime: otEnd1.trim(),
            ...(overtimeHasTwoShifts
              ? {
                  secondStartTime: otStart2.trim(),
                  secondEndTime: otEnd2.trim(),
                }
              : {}),
          },
          ...(otMissingShift1
            ? {
                proposedCheckIn: vnIsoFromWorkDateAndTime(workDate, otStart1.trim()),
                proposedCheckOut: vnIsoFromWorkDateAndTime(workDate, otEnd1.trim()),
              }
            : {}),
          ...(otMissingShift2
            ? {
                proposedCheckIn2: vnIsoFromWorkDateAndTime(workDate, otStart2.trim()),
                proposedCheckOut2: vnIsoFromWorkDateAndTime(workDate, otEnd2.trim()),
              }
            : {}),
          note: trimmedReason,
          evidencePhotos,
        });
      }

      onSuccess?.();
      onOpenChange(false);
    } catch (error) {
      submittingRef.current = false;
      const msg = (error as { response?: { data?: { message?: string | string[] } } })?.response
        ?.data?.message;
      const resolved = Array.isArray(msg)
        ? msg.join(', ')
        : msg || 'Không thể gửi phiếu. Vui lòng kiểm tra lại thông tin và kết nối mạng.';
      setSubmitError(resolved);
    }
  };

  const incidentRequiresLocation = Boolean(
    isIncidentMode && incidentPrefill && isGpsAttendanceIncident(incidentPrefill.exceptionType),
  );

  const reasonLabel = attendanceType === 'OVERTIME' ? 'Nội dung công việc *' : 'Lý do *';

  const reasonPlaceholder = isIncidentMode
    ? 'Mô tả thêm bối cảnh sự cố chấm công (nếu cần)'
    : isLeaveMode
      ? selectedLeaveType?.requiresDoc
        ? 'Mô tả tình trạng sức khỏe'
        : 'Nhập lý do nghỉ phép'
      : attendanceType === 'MISSED_PUNCH'
        ? 'VD: Quên chấm vào ca sáng'
        : attendanceType === 'WRONG_SCHEDULE'
          ? 'VD: Đổi sang ca chiều theo phân công cửa hàng'
          : attendanceType === 'LATE_ARRIVAL'
            ? 'VD: Kẹt xe hoặc có việc đột xuất buổi sáng'
            : attendanceType === 'OVERTIME'
              ? 'Mô tả công việc làm thêm giờ'
              : 'Nhập nội dung cần quản lý xem xét';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <DialogTitle>Xin duyệt công</DialogTitle>
            <DialogDescription className="mt-1">
              {isIncidentMode && incidentPrefill
                ? 'Đơn sự cố chấm công đã được điền sẵn từ lần chấm lỗi. Kiểm tra thông tin rồi bấm Gửi phiếu.'
                : !canPickEmployee && user?.fullName
                  ? `${user.fullName} · Chọn loại phiếu và điền thông tin để gửi quản lý duyệt.`
                  : 'Chọn loại phiếu và điền đầy đủ thông tin để gửi quản lý xét duyệt.'}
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
                  Loại sự cố được khóa theo lỗi chấm công vừa gặp. Phiếu chỉ được gửi sau khi bạn
                  kiểm tra và bấm Gửi phiếu.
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
                      setIncidentAppliesTo(event.target.value as AttendanceIncidentAppliesTo)
                    }
                  >
                    <option value="CHECK_IN">In (Check-in)</option>
                    <option value="CHECK_OUT">Out (Check-out)</option>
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
                        : '— Chọn ca làm —'}
                    </option>
                    {(schedules ?? []).map((schedule) => (
                      <option key={schedule.id} value={schedule.id}>
                        {schedule.name} · {schedule.startTime}–{schedule.endTime}
                        {schedule.secondStartTime && schedule.secondEndTime
                          ? ` · ${schedule.secondStartTime}–${schedule.secondEndTime}`
                          : ''}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="wa-inc-location">
                    {incidentRequiresLocation
                      ? 'Chi nhánh / Điểm chấm công *'
                      : 'Chi nhánh / Điểm chấm công'}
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
                        ? 'Đang tải điểm chấm…'
                        : incidentPrefill.branchName && !manualLocations?.length
                          ? incidentPrefill.branchName
                          : '— Chọn điểm chấm công —'}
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

              {incidentRequiresLocation && !manualLocationsLoading && !incidentBranchLocationId ? (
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
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : 'border-border bg-canvas/70 text-ink-muted'
                  }`}
                >
                  <span>Số ngày nghỉ: {leaveDays} ngày</span>
                  {leaveRemaining !== null && leaveAllocated !== null ? (
                    <>
                      <span>
                        {' '}
                        · Quỹ phép còn: {leaveRemaining} / {leaveAllocated} ngày
                      </span>
                      {leaveExceedsQuota ? (
                        <span className="ml-1 font-semibold">(Vượt quá quỹ phép còn lại)</span>
                      ) : null}
                    </>
                  ) : selectedLeaveType.requiresDoc ? (
                    <span> · Bắt buộc đính kèm giấy khám bệnh / đơn thuốc hoặc ảnh minh chứng</span>
                  ) : (
                    <span> · Không trừ phép năm</span>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 2.1 BÙ CÔNG (MISSED_PUNCH) */}
          {attendanceType === 'MISSED_PUNCH' ? (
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
                        {schedule.name} · {schedule.startTime}–{schedule.endTime}
                        {schedule.secondStartTime && schedule.secondEndTime
                          ? ` · ${schedule.secondStartTime}–${schedule.secondEndTime}`
                          : ''}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div
                className={
                  showShift2 ? 'grid grid-cols-1 gap-4 sm:grid-cols-2' : 'grid grid-cols-1 gap-4'
                }
              >
                <div>
                  <Label htmlFor="wa-mp-branch1">
                    {showShift2 ? 'Chi nhánh ca 1 *' : 'Chi nhánh *'}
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
                  Đã chấm ngày này: In {actualPunches.in1 || '--:--'} · Out{' '}
                  {actualPunches.out1 || '--:--'}
                  {actualPunches.hasShift2
                    ? ` · Ca 2: In ${actualPunches.in2 || '--:--'} · Out ${actualPunches.out2 || '--:--'}`
                    : ''}
                </p>
              ) : null}

              {/* Khối Ca 1 */}
              <div className="space-y-3 rounded-xl border border-border bg-canvas/30 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-ink">Ca 1</span>
                  {selectedSchedule ? (
                    <span className="text-xs text-ink-muted">
                      Giờ chuẩn: {selectedSchedule.startTime} – {selectedSchedule.endTime}
                    </span>
                  ) : null}
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="wa-mp-in1">In 1 *</Label>
                    <TimeInput
                      id="wa-mp-in1"
                      aria-label="In 1"
                      showSeconds={false}
                      className="mt-1 h-11"
                      value={checkIn1}
                      onChange={(val) => {
                        manualEditedPunchesRef.current.in1 = true;
                        setCheckIn1(val);
                      }}
                    />
                  </div>
                  <div>
                    <Label htmlFor="wa-mp-out1">Out 1 *</Label>
                    <TimeInput
                      id="wa-mp-out1"
                      aria-label="Out 1"
                      showSeconds={false}
                      className="mt-1 h-11"
                      value={checkOut1}
                      onChange={(val) => {
                        manualEditedPunchesRef.current.out1 = true;
                        setCheckOut1(val);
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Khối Ca 2 */}
              {showShift2 ? (
                <div className="space-y-3 rounded-xl border border-dashed border-border bg-canvas/20 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-ink">Ca 2</span>
                      {selectedSchedule?.secondStartTime && selectedSchedule?.secondEndTime ? (
                        <span className="text-xs text-ink-muted">
                          Giờ chuẩn: {selectedSchedule.secondStartTime} –{' '}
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
                        setCheckIn2('');
                        setCheckOut2('');
                      }}
                    >
                      <Trash2 className="size-3.5" /> Xóa ca 2
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="wa-mp-in2">In 2 *</Label>
                      <TimeInput
                        id="wa-mp-in2"
                        aria-label="In 2"
                        showSeconds={false}
                        className="mt-1 h-11"
                        value={checkIn2}
                        onChange={(val) => {
                          manualEditedPunchesRef.current.in2 = true;
                          setCheckIn2(val);
                        }}
                      />
                    </div>
                    <div>
                      <Label htmlFor="wa-mp-out2">Out 2 *</Label>
                      <TimeInput
                        id="wa-mp-out2"
                        aria-label="Out 2"
                        showSeconds={false}
                        className="mt-1 h-11"
                        value={checkOut2}
                        onChange={(val) => {
                          manualEditedPunchesRef.current.out2 = true;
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
          {attendanceType === 'WRONG_SCHEDULE' ? (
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
                            : ''
                        }`
                      : 'Chưa có lịch ca'}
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
                        : ''}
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

              {missingPunchSupplementState.needsShift1 ||
              missingPunchSupplementState.needsShift2 ? (
                <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-amber-950">
                      Bổ sung giờ chấm thiếu *
                    </span>
                    <span className="text-xs text-amber-800">
                      Đã chấm: In {actualPunches.in1 || '--:--'} · Out{' '}
                      {actualPunches.out1 || '--:--'}
                    </span>
                  </div>
                  {missingPunchSupplementState.needsShift1 ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="wa-ws-in1">In 1 *</Label>
                        <TimeInput
                          id="wa-ws-in1"
                          aria-label="In 1"
                          showSeconds={false}
                          className="mt-1 h-11 bg-white"
                          value={checkIn1}
                          onChange={(val) => {
                            manualEditedPunchesRef.current.in1 = true;
                            setCheckIn1(val);
                          }}
                        />
                      </div>
                      <div>
                        <Label htmlFor="wa-ws-out1">Out 1 *</Label>
                        <TimeInput
                          id="wa-ws-out1"
                          aria-label="Out 1"
                          showSeconds={false}
                          className="mt-1 h-11 bg-white"
                          value={checkOut1}
                          onChange={(val) => {
                            manualEditedPunchesRef.current.out1 = true;
                            setCheckOut1(val);
                          }}
                        />
                      </div>
                    </div>
                  ) : null}
                  {missingPunchSupplementState.needsShift2 ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="wa-ws-in2">In 2 *</Label>
                        <TimeInput
                          id="wa-ws-in2"
                          aria-label="In 2"
                          showSeconds={false}
                          className="mt-1 h-11 bg-white"
                          value={checkIn2}
                          onChange={(val) => {
                            manualEditedPunchesRef.current.in2 = true;
                            setCheckIn2(val);
                          }}
                        />
                      </div>
                      <div>
                        <Label htmlFor="wa-ws-out2">Out 2 *</Label>
                        <TimeInput
                          id="wa-ws-out2"
                          aria-label="Out 2"
                          showSeconds={false}
                          className="mt-1 h-11 bg-white"
                          value={checkOut2}
                          onChange={(val) => {
                            manualEditedPunchesRef.current.out2 = true;
                            setCheckOut2(val);
                          }}
                        />
                      </div>
                    </div>
                  ) : null}
                  {missingPunchSupplementState.error ? (
                    <p className="text-xs text-rose-600">{missingPunchSupplementState.error}</p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 2.3 XIN ĐI MUỘN (LATE_ARRIVAL) */}
          {attendanceType === 'LATE_ARRIVAL' ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="wa-late-date">Ngày làm *</Label>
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
                  <Label htmlFor="wa-late-time">In (Giờ đến) *</Label>
                  <TimeInput
                    id="wa-late-time"
                    aria-label="In"
                    showSeconds={false}
                    required
                    className="mt-1 h-11"
                    value={lateArrivalTime}
                    onChange={(val) => {
                      manualLateArrivalRef.current = true;
                      setLateArrivalTime(val);
                      if (!actualPunches.in1 && !manualEditedPunchesRef.current.in1) {
                        setCheckIn1(val);
                      }
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="wa-late-schedule">Ca làm *</Label>
                  <Select
                    id="wa-late-schedule"
                    className="mt-1 min-h-11"
                    value={workScheduleId}
                    onChange={(event) => {
                      manualScheduleRef.current = true;
                      setWorkScheduleId(event.target.value);
                    }}
                  >
                    <option value="">— Chọn ca làm —</option>
                    {(schedules ?? []).map((schedule) => (
                      <option key={schedule.id} value={schedule.id}>
                        {schedule.name} · {schedule.startTime}–{schedule.endTime}
                        {schedule.secondStartTime && schedule.secondEndTime
                          ? ` · ${schedule.secondStartTime}–${schedule.secondEndTime}`
                          : ''}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="wa-late-branch">Chi nhánh *</Label>
                  <Select
                    id="wa-late-branch"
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
              </div>

              {suggestions?.workScheduleName && suggestions.startTime ? (
                <p className="rounded-xl border border-border bg-canvas/70 px-3 py-2 text-xs text-ink-muted">
                  Ca của bạn: {suggestions.workScheduleName} · Bắt đầu {suggestions.startTime}
                  {lateDiffMinutes !== null ? ` (muộn dự kiến ~${lateDiffMinutes} phút)` : ''}
                </p>
              ) : null}

              {missingPunchSupplementState.needsShift1 ||
              missingPunchSupplementState.needsShift2 ? (
                <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-amber-950">
                      Bổ sung giờ chấm thiếu *
                    </span>
                    <span className="text-xs text-amber-800">
                      Đã chấm: In {actualPunches.in1 || '--:--'} · Out{' '}
                      {actualPunches.out1 || '--:--'}
                    </span>
                  </div>
                  {missingPunchSupplementState.needsShift1 ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="wa-late-in1">In 1 *</Label>
                        <TimeInput
                          id="wa-late-in1"
                          aria-label="In 1"
                          showSeconds={false}
                          className="mt-1 h-11 bg-white"
                          value={checkIn1 || lateArrivalTime}
                          onChange={(val) => {
                            manualEditedPunchesRef.current.in1 = true;
                            setCheckIn1(val);
                          }}
                        />
                      </div>
                      <div>
                        <Label htmlFor="wa-late-out1">Out 1 *</Label>
                        <TimeInput
                          id="wa-late-out1"
                          aria-label="Out 1"
                          showSeconds={false}
                          className="mt-1 h-11 bg-white"
                          value={checkOut1}
                          onChange={(val) => {
                            manualEditedPunchesRef.current.out1 = true;
                            setCheckOut1(val);
                          }}
                        />
                      </div>
                    </div>
                  ) : null}
                  {missingPunchSupplementState.needsShift2 ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="wa-late-in2">In 2 *</Label>
                        <TimeInput
                          id="wa-late-in2"
                          aria-label="In 2"
                          showSeconds={false}
                          className="mt-1 h-11 bg-white"
                          value={checkIn2}
                          onChange={(val) => {
                            manualEditedPunchesRef.current.in2 = true;
                            setCheckIn2(val);
                          }}
                        />
                      </div>
                      <div>
                        <Label htmlFor="wa-late-out2">Out 2 *</Label>
                        <TimeInput
                          id="wa-late-out2"
                          aria-label="Out 2"
                          showSeconds={false}
                          className="mt-1 h-11 bg-white"
                          value={checkOut2}
                          onChange={(val) => {
                            manualEditedPunchesRef.current.out2 = true;
                            setCheckOut2(val);
                          }}
                        />
                      </div>
                    </div>
                  ) : null}
                  {missingPunchSupplementState.error ? (
                    <p className="text-xs text-rose-600">{missingPunchSupplementState.error}</p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 2.4 LÀM THÊM GIỜ (OVERTIME — ĐIỀN CA THỦ CÔNG) */}
          {attendanceType === 'OVERTIME' ? (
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
                    onChange={(event) => {
                      manualOtTimesKeyRef.current = '';
                      setWorkDate(event.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="wa-ot-schedule">Ca làm *</Label>
                  <Select
                    id="wa-ot-schedule"
                    className="mt-1 min-h-11"
                    value={workScheduleId}
                    onChange={(event) => {
                      manualScheduleRef.current = true;
                      setWorkScheduleId(event.target.value);
                    }}
                  >
                    <option value="">— Chọn ca làm —</option>
                    {(schedules ?? []).map((schedule) => (
                      <option key={schedule.id} value={schedule.id}>
                        {schedule.name} · {schedule.startTime}–{schedule.endTime}
                        {schedule.secondStartTime && schedule.secondEndTime
                          ? ` · ${schedule.secondStartTime}–${schedule.secondEndTime}`
                          : ''}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div>
                <Label htmlFor="wa-ot-branch">Chi nhánh *</Label>
                <Select
                  id="wa-ot-branch"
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

              {actualPunches.in1 && actualPunches.out1 ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  {overtimeHasTwoShifts ? (
                    <span>
                      Đã chấm · Ca 1: In {actualPunches.in1 || '—'} · Out{' '}
                      {actualPunches.out1 || '—'} · Ca 2: In {actualPunches.in2 || '—'} · Out{' '}
                      {actualPunches.out2 || '—'}
                    </span>
                  ) : (
                    <span>
                      Đã chấm: In {actualPunches.in1} · Out {actualPunches.out1}
                      {suggestions?.startTime && suggestions?.endTime
                        ? ` · Ca gốc: ${suggestions.startTime} – ${suggestions.endTime}`
                        : ''}
                    </span>
                  )}
                </div>
              ) : (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Chấm thiếu (In {actualPunches.in1 || '--:--'} · Out{' '}
                  {actualPunches.out1 || '--:--'}) · Điền đủ giờ In/Out bên dưới.
                </p>
              )}

              {overtimeHasTwoShifts ? (
                <div className="space-y-3">
                  <div className="space-y-2.5 rounded-xl border border-border bg-canvas/40 p-3.5">
                    <span className="text-sm font-medium text-ink">Ca 1</span>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="wa-ot-s1-start">In 1 *</Label>
                        <TimeInput
                          id="wa-ot-s1-start"
                          aria-label="In 1"
                          showSeconds={false}
                          className="mt-1 h-11"
                          value={otStart1}
                          onChange={setOtStart1}
                        />
                      </div>
                      <div>
                        <Label htmlFor="wa-ot-s1-end">Out 1 *</Label>
                        <TimeInput
                          id="wa-ot-s1-end"
                          aria-label="Out 1"
                          showSeconds={false}
                          className="mt-1 h-11"
                          value={otEnd1}
                          onChange={setOtEnd1}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="space-y-2.5 rounded-xl border border-dashed border-border bg-canvas/20 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-ink">Ca 2</span>
                      {sortedDaySessions.length < 2 ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-8 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                          onClick={() => {
                            manualOtShift2Ref.current = true;
                            setOtShowShift2(false);
                            setOtStart2('');
                            setOtEnd2('');
                          }}
                        >
                          <Trash2 className="size-3.5" /> Xóa ca 2
                        </Button>
                      ) : null}
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="wa-ot-s2-start">In 2 *</Label>
                        <TimeInput
                          id="wa-ot-s2-start"
                          aria-label="In 2"
                          showSeconds={false}
                          className="mt-1 h-11"
                          value={otStart2}
                          onChange={setOtStart2}
                        />
                      </div>
                      <div>
                        <Label htmlFor="wa-ot-s2-end">Out 2 *</Label>
                        <TimeInput
                          id="wa-ot-s2-end"
                          aria-label="Out 2"
                          showSeconds={false}
                          className="mt-1 h-11"
                          value={otEnd2}
                          onChange={setOtEnd2}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="rounded-xl border border-border bg-canvas/40 p-3.5">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="wa-ot-start">In *</Label>
                        <TimeInput
                          id="wa-ot-start"
                          aria-label="In"
                          showSeconds={false}
                          className="mt-1 h-11"
                          value={otStart1}
                          onChange={setOtStart1}
                        />
                      </div>
                      <div>
                        <Label htmlFor="wa-ot-end">Out *</Label>
                        <TimeInput
                          id="wa-ot-end"
                          aria-label="Out"
                          showSeconds={false}
                          className="mt-1 h-11"
                          value={otEnd1}
                          onChange={setOtEnd1}
                        />
                      </div>
                    </div>
                  </div>
                  <div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        manualOtShift2Ref.current = true;
                        setOtShowShift2(true);
                      }}
                    >
                      <Plus className="size-4" /> Thêm ca 2
                    </Button>
                  </div>
                </div>
              )}

              {overtimeTimeError ? (
                <p className="text-xs text-rose-600">{overtimeTimeError}</p>
              ) : null}
            </div>
          ) : null}

          {!isLeaveMode &&
          (attendanceType === 'MISSED_PUNCH' || attendanceType === 'OVERTIME') &&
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
              {isLeaveMode
                ? selectedLeaveType?.requiresDoc
                  ? `Giấy tờ / Ảnh chứng minh * (${evidencePhotos.length}/5)`
                  : `Ảnh minh chứng (${evidencePhotos.length}/5)`
                : isIncidentMode
                  ? `Ảnh minh chứng (${evidencePhotos.length}/5)`
                  : `Ảnh minh chứng * (${evidencePhotos.length}/5)`}
            </Label>
            <div className="flex flex-wrap items-start gap-2">
              <EvidencePhotoAddButton
                remainingSlots={Math.max(0, 5 - evidencePhotos.length)}
                onAddPhotos={(photos) =>
                  setEvidencePhotos((current) => [...current, ...photos].slice(0, 5))
                }
                onProcessingChange={setCompressingPhotos}
              />
              {isLeaveMode && selectedLeaveType?.requiresDoc ? (
                <Button asChild type="button" variant="secondary" size="sm" disabled={uploadingDoc}>
                  <label className="cursor-pointer">
                    {uploadingDoc ? 'Đang tải…' : docKey ? 'Đổi tệp' : 'Tải tệp'}
                    <input
                      type="file"
                      accept=".pdf,image/*"
                      className="sr-only"
                      disabled={uploadingDoc}
                      onChange={(event) => {
                        const files = Array.from(event.currentTarget.files ?? []);
                        event.currentTarget.value = '';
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
                    setDocName('');
                  }}
                >
                  Xóa tệp
                </button>
              </div>
            ) : null}

            <EvidencePhotoGrid
              photos={evidencePhotos}
              columnsClassName="grid-cols-3 gap-2 sm:grid-cols-5"
              onRemove={(index) =>
                setEvidencePhotos((current) =>
                  current.filter((_, itemIndex) => itemIndex !== index),
                )
              }
            />
          </div>

          {submitError ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
            >
              {submitError}
            </div>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Hủy
            </Button>
            <Button type="submit" disabled={isInvalid}>
              {pending ? 'Đang gửi…' : 'Gửi phiếu'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
