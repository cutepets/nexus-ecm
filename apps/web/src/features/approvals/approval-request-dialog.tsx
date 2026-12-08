'use client';

import { Clock3, ExternalLink, Paperclip, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  UpdateWorkApprovalRequestInput,
  UpdateWorkApprovalRequestResponse,
} from '@nexus/shared';
import { EvidencePhotoAddButton, EvidencePhotoGrid } from '@/components/shared/evidence-photo-grid';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { TimeInput } from '@/components/ui/time-input';
import {
  type AttendanceApprovalHistoryEntry,
  type AttendanceRecord,
  type ApprovalRequestPayload,
  useAttendanceBranchOptions,
  useAttendanceDetail,
  useAttendanceHistory,
  useAttendanceApprovalHistory,
  useCreateAttendanceApprovalRequest,
  useDeleteAttendanceApprovalRequest,
  useEligibleLocations,
  useManualAttendanceWorkSchedules,
  useReviewAttendanceApproval,
  useWithdrawAttendanceApprovalRequest,
} from '@/features/attendance/api';
import { useEmployees } from '@/features/employees/api';
import type { LeaveRequest, LeaveRequestEvent } from '@/features/leave/api';
import {
  formatLeaveTypeName,
  useDecideLeave,
  useDeleteLeaveAsManager,
  useLeaveRequest,
  useLeaveTypes,
  useUpdateLeave,
  useWithdrawLeave,
} from '@/features/leave/api';
import {
  unifiedItemToAttendanceRecord,
  unifiedItemToLeaveRequest,
} from '@/features/approvals/unified-approvals-adapter';
import {
  canManagerEditWorkApproval,
  extractActualPunchTimes,
  formatActualShiftHint,
  formatHistoryChangeLine,
  useUpdateWorkApprovalRequest,
  type WorkApprovalEditHistoryMeta,
} from '@/features/approvals/work-approval-edit-api';
import { useAuthStore } from '@/stores/auth-store';
import { resolveClientUrl } from '@/lib/api-client';
import { formatVnDate, formatVnDateTime, formatVnTime } from '@/lib/vn-time';

export type ApprovalRequest =
  | { kind: 'ATTENDANCE'; request: AttendanceRecord }
  | { kind: 'LEAVE'; request: LeaveRequest };

const ATTENDANCE_REASON: Record<string, string> = {
  WRONG_SCHEDULE: 'Đổi / bổ sung ca',
  GPS_UNAVAILABLE: 'Lỗi GPS',
  GPS_PERMISSION_DENIED: 'Chưa cấp quyền GPS',
  OUTSIDE_GEOFENCE: 'Ngoài điểm chấm công',
  CAMERA_PERMISSION_DENIED: 'Không cấp quyền camera',
  FACE_UNRECOGNIZED: 'Lỗi nhận diện',
  MANUAL_ATTENDANCE: 'Chấm công thủ công',
  MISSED_PUNCH: 'Quên chấm công',
  LATE_ARRIVAL: 'Xin đi muộn',
  OVERTIME: 'Làm thêm giờ',
  OTHER: 'Lý do khác',
};

function requestedTime(value?: string | null) {
  if (!value) return '';
  const formatted = formatVnTime(value, { seconds: false });
  return formatted || value;
}

function isCompleteTime(value: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

function timeToMinutes(value: string) {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function requestedDateTime(workDate: string, time: string) {
  return time ? new Date(`${workDate.slice(0, 10)}T${time}:00+07:00`).toISOString() : undefined;
}

function attendanceItemDetail(item: NonNullable<AttendanceRecord['approvalItems']>[number]) {
  if (item.type === 'WRONG_SCHEDULE') {
    const times = [
      item.proposedCheckIn && `Vào 1: ${requestedTime(item.proposedCheckIn)}`,
      item.proposedCheckOut && `Ra 1: ${requestedTime(item.proposedCheckOut)}`,
      item.proposedCheckIn2 && `Vào 2: ${requestedTime(item.proposedCheckIn2)}`,
      item.proposedCheckOut2 && `Ra 2: ${requestedTime(item.proposedCheckOut2)}`,
    ]
      .filter(Boolean)
      .join(' · ');
    const base = item.workScheduleName ? `Ca mới: ${item.workScheduleName}` : 'Thay đổi ca làm';
    return times ? `${base} · ${times}` : base;
  }
  if (item.type === 'OVERTIME') {
    const punchParts = [
      item.proposedCheckIn && `Vào 1: ${requestedTime(item.proposedCheckIn)}`,
      item.proposedCheckOut && `Ra 1: ${requestedTime(item.proposedCheckOut)}`,
      item.proposedCheckIn2 && `Vào 2: ${requestedTime(item.proposedCheckIn2)}`,
      item.proposedCheckOut2 && `Ra 2: ${requestedTime(item.proposedCheckOut2)}`,
    ]
      .filter(Boolean)
      .join(' · ');
    if (item.manualScheduleTimes?.startTime && item.manualScheduleTimes?.endTime) {
      const m = item.manualScheduleTimes;
      const base =
        m.secondStartTime && m.secondEndTime
          ? `Ca 1: ${m.startTime}–${m.endTime} · Ca 2: ${m.secondStartTime}–${m.secondEndTime}`
          : `Ca thủ công: ${m.startTime}–${m.endTime}`;
      return punchParts ? `${base} (${punchParts})` : base;
    }
    return `Xin ${item.overtimeMinutes ?? 0} phút${item.decision === 'APPROVED' ? ` · Duyệt ${item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? 0} phút` : ''}`;
  }
  if (item.type === 'MISSED_PUNCH')
    return [
      item.proposedCheckIn && `Vào 1: ${requestedTime(item.proposedCheckIn)}`,
      item.proposedCheckOut && `Ra 1: ${requestedTime(item.proposedCheckOut)}`,
      item.proposedCheckIn2 && `Vào 2: ${requestedTime(item.proposedCheckIn2)}`,
      item.proposedCheckOut2 && `Ra 2: ${requestedTime(item.proposedCheckOut2)}`,
    ]
      .filter(Boolean)
      .join(' · ');
  if (item.type === 'LATE_ARRIVAL') {
    const extraParts = [
      item.proposedCheckIn && `Giờ xin: ${requestedTime(item.proposedCheckIn)}`,
      item.proposedCheckOut && `Ra 1: ${requestedTime(item.proposedCheckOut)}`,
      item.proposedCheckIn2 && `Vào 2: ${requestedTime(item.proposedCheckIn2)}`,
      item.proposedCheckOut2 && `Ra 2: ${requestedTime(item.proposedCheckOut2)}`,
    ]
      .filter(Boolean)
      .join(' · ');
    return extraParts || 'Xin miễn phạt đi muộn';
  }
  const fallbackTimes = [
    item.proposedCheckIn && `Vào 1: ${requestedTime(item.proposedCheckIn)}`,
    item.proposedCheckOut && `Ra 1: ${requestedTime(item.proposedCheckOut)}`,
    item.proposedCheckIn2 && `Vào 2: ${requestedTime(item.proposedCheckIn2)}`,
    item.proposedCheckOut2 && `Ra 2: ${requestedTime(item.proposedCheckOut2)}`,
  ]
    .filter(Boolean)
    .join(' · ');
  return fallbackTimes;
}

const HISTORY_LABEL: Record<string, string> = {
  CREATE: 'Gửi phiếu',
  UPDATE: 'Cập nhật phiếu',
  CANCEL_APPROVAL: 'Hủy duyệt',
  NEEDS_MORE_INFO: 'Yêu cầu bổ sung',
  APPROVE: 'Duyệt',
  REJECT: 'Từ chối',
  DELETE: 'Xóa phiếu',
  EXPORT: 'Xuất',
};

const LEAVE_ACTION_LABEL: Record<string, string> = {
  CREATED: 'Tạo đơn',
  UPDATED: 'Sửa đơn / bổ sung thông tin',
  APPROVED: 'Duyệt đơn',
  REJECTED: 'Từ chối đơn',
  NEEDS_MORE_INFO: 'Yêu cầu bổ sung',
  APPROVAL_CANCELLED: 'Hủy duyệt',
  WITHDRAWN: 'Rút đơn',
  DELETED: 'Xóa đơn',
};

export function ApprovalRequestDialog({
  open,
  onOpenChange,
  value,
  onUpdated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: ApprovalRequest | null;
  onUpdated?: (updated: UpdateWorkApprovalRequestResponse) => void;
}) {
  const attendance = value?.kind === 'ATTENDANCE' ? value.request : null;
  const leave = value?.kind === 'LEAVE' ? value.request : null;
  const currentUser = useAuthStore((state) => state.user);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const employeeId = currentUser?.employeeId;
  const permissionScopes = currentUser?.permissionScopes;
  const isAdmin = Boolean(
    currentUser?.isSuperAdmin ||
      currentUser?.roles.includes('admin') ||
      currentUser?.roles.includes('ADMIN'),
  );
  const canReadAttendance = hasPermission('attendance:read');
  const canReviewAttendance = hasPermission('attendance:review');
  const attendanceReadScope = permissionScopes?.['attendance:read'];
  const canReadAttendanceDetail = Boolean(
    canReadAttendance &&
      (isAdmin ||
        canReviewAttendance ||
        hasPermission('attendance:update') ||
        attendanceReadScope === 'ALL' ||
        attendanceReadScope === 'BRANCH' ||
        (attendance && employeeId === attendance.employee.id)),
  );

  const [liveAttendance, setLiveAttendance] = useState<{
    record: AttendanceRecord;
    previousId?: string | null;
    updatedAt: number;
  } | null>(null);
  const [liveLeave, setLiveLeave] = useState<{
    record: LeaveRequest;
    updatedAt: number;
  } | null>(null);
  const [managerEditing, setManagerEditing] = useState(false);
  const [editNote, setEditNote] = useState('');
  const [attWorkDate, setAttWorkDate] = useState('');
  const [attShowShift2, setAttShowShift2] = useState(false);
  const [leaveTypeId, setLeaveTypeId] = useState('');

  const activeAttendanceId = liveAttendance?.record.id ?? attendance?.id ?? '';
  const activeLeaveId = liveLeave?.record.id ?? leave?.id ?? '';

  const leaveDetailQuery = useLeaveRequest(open && activeLeaveId ? activeLeaveId : '');
  const baseLeaveData = leaveDetailQuery.data ?? leave;
  const attendanceDetailQuery = useAttendanceDetail(
    open && activeAttendanceId && canReadAttendanceDetail ? activeAttendanceId : '',
  );
  const baseAttendanceDetail = attendanceDetailQuery.data ?? attendance;

  const attendanceDetailFresh = Boolean(
    liveAttendance &&
      attendanceDetailQuery.data &&
      attendanceDetailQuery.data.id === liveAttendance.record.id &&
      attendanceDetailQuery.dataUpdatedAt >= liveAttendance.updatedAt,
  );
  const displayAttendance = liveAttendance
    ? attendanceDetailFresh
      ? attendanceDetailQuery.data!
      : liveAttendance.record
    : attendance;
  const attendanceDetail = liveAttendance
    ? attendanceDetailFresh
      ? attendanceDetailQuery.data!
      : {
          ...(attendanceDetailQuery.data?.id === liveAttendance.record.id
            ? attendanceDetailQuery.data
            : liveAttendance.record),
          ...liveAttendance.record,
        }
    : baseAttendanceDetail;

  const leaveDetailFresh = Boolean(
    liveLeave &&
      leaveDetailQuery.data &&
      leaveDetailQuery.data.id === liveLeave.record.id &&
      leaveDetailQuery.dataUpdatedAt >= liveLeave.updatedAt,
  );
  const leaveData = liveLeave
    ? leaveDetailFresh
      ? leaveDetailQuery.data!
      : liveLeave.record
    : baseLeaveData;

  const status = displayAttendance
    ? (displayAttendance.approvalDisplayStatus ?? displayAttendance.approvalStatus)
    : leaveData?.status;
  const isOwner = Boolean(displayAttendance && employeeId === displayAttendance.employee.id);
  const isEditableStatus = status === 'PENDING' || status === 'NEEDS_MORE_INFO';
  const canManagerEditAttendance = Boolean(
    displayAttendance && canManagerEditWorkApproval(currentUser, 'ATTENDANCE', status),
  );
  const canManagerEditLeave = Boolean(
    leaveData && canManagerEditWorkApproval(currentUser, 'LEAVE', leaveData.status),
  );
  const canEditAttendance = Boolean(isOwner && isEditableStatus && !canManagerEditAttendance);
  const canEditLeave = Boolean(
    leaveData &&
      employeeId === leaveData.employee.id &&
      hasPermission('leave:create') &&
      ['PENDING', 'NEEDS_MORE_INFO', 'REJECTED'].includes(leaveData.status) &&
      !canManagerEditLeave,
  );
  const canProcessAttendance = Boolean(
    displayAttendance && canReviewAttendance && (isEditableStatus || status === 'APPROVED'),
  );
  const canProcessLeave = Boolean(
    leaveData &&
      hasPermission('leave:approve') &&
      (isEditableStatus || leaveData.status === 'APPROVED'),
  );
  const canDeleteLeave = Boolean(
    leaveData &&
      hasPermission('leave:approve') &&
      ['PENDING', 'NEEDS_MORE_INFO'].includes(leaveData.status),
  );
  const canWithdrawAttendance = Boolean(
    displayAttendance &&
      isOwner &&
      hasPermission('attendance:create') &&
      ['PENDING', 'NEEDS_MORE_INFO'].includes(status ?? ''),
  );
  const canDeleteAttendance = Boolean(
    displayAttendance &&
      (canWithdrawAttendance || isAdmin) &&
      ['PENDING', 'NEEDS_MORE_INFO'].includes(status ?? ''),
  );
  const [editing, setEditing] = useState(false);
  const [confirmDeleteAttendanceOpen, setConfirmDeleteAttendanceOpen] = useState(false);
  const [attendanceDetailOpen, setAttendanceDetailOpen] = useState(false);
  const [note, setNote] = useState(attendance?.approvalRequestNote ?? '');
  const [requestType, setRequestType] = useState('');
  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [checkIn2, setCheckIn2] = useState('');
  const [checkOut2, setCheckOut2] = useState('');
  const [overtimeMinutes, setOvertimeMinutes] = useState('');
  const [overtimeApprovedMinutes, setOvertimeApprovedMinutes] = useState('');
  const [otManualStart1, setOtManualStart1] = useState('');
  const [otManualEnd1, setOtManualEnd1] = useState('');
  const [otManualStart2, setOtManualStart2] = useState('');
  const [otManualEnd2, setOtManualEnd2] = useState('');
  const [workScheduleId, setWorkScheduleId] = useState('');
  const [workScheduleBranchIds, setWorkScheduleBranchIds] = useState<string[]>([]);
  const [branchLocationId, setBranchLocationId] = useState('');
  const [targetEmployeeId, setTargetEmployeeId] = useState('');
  const [evidencePhotos, setEvidencePhotos] = useState<string[]>([]);
  const [removedEvidencePhotoIndexes, setRemovedEvidencePhotoIndexes] = useState<number[]>([]);
  const [compressingPhotos, setCompressingPhotos] = useState(false);
  const [leaveReason, setLeaveReason] = useState(leaveData?.reason ?? '');
  const [leaveStartDate, setLeaveStartDate] = useState('');
  const [leaveEndDate, setLeaveEndDate] = useState('');
  const [leavePhotos, setLeavePhotos] = useState<string[]>([]);
  const [reviewNote, setReviewNote] = useState('');
  const historyQuery = useAttendanceApprovalHistory(
    activeAttendanceId || undefined,
    Boolean(open && activeAttendanceId && canReadAttendance),
  );
  const { data: apiLeaveTypes } = useLeaveTypes(Boolean(open && managerEditing && leave));
  const leaveTypeOptions = useMemo(() => {
    const base = apiLeaveTypes ?? [];
    if (leaveData?.leaveType?.id && !base.some((item) => item.id === leaveData.leaveType.id)) {
      return [
        {
          id: leaveData.leaveType.id,
          name: leaveData.leaveType.name,
          defaultQuota: 0,
          requiresDoc: leaveData.leaveType.requiresDoc,
        },
        ...base,
      ];
    }
    return base;
  }, [apiLeaveTypes, leaveData?.leaveType]);
  const updateRequest = useCreateAttendanceApprovalRequest();
  const updateWorkApproval = useUpdateWorkApprovalRequest();
  const reviewRequest = useReviewAttendanceApproval();
  const updateLeave = useUpdateLeave(leaveData?.id ?? '');
  const decideLeave = useDecideLeave(leaveData?.id ?? '');
  const deleteLeave = useDeleteLeaveAsManager();
  const deleteAttendance = useDeleteAttendanceApprovalRequest();
  const withdrawAttendance = useWithdrawAttendanceApprovalRequest();
  const withdrawLeave = useWithdrawLeave();
  const isRemovingAttendance = withdrawAttendance.isPending || deleteAttendance.isPending;
  const submittingRef = useRef(false);
  const editedTimeFieldsRef = useRef({
    in1: false,
    out1: false,
    in2: false,
    out2: false,
  });
  const firstItem = attendanceDetail?.approvalItems?.[0] ?? displayAttendance?.approvalItems?.[0];
  const originalAttWorkDate = displayAttendance ? displayAttendance.workDate.slice(0, 10) : '';
  const activePunchDate = managerEditing ? attWorkDate || originalAttWorkDate : originalAttWorkDate;
  const isDifferentPunchDate = Boolean(
    activePunchDate && originalAttWorkDate && activePunchDate !== originalAttWorkDate,
  );
  const dayAttendanceQuery = useAttendanceHistory(
    {
      employeeId: displayAttendance?.employee.id,
      from: activePunchDate || undefined,
      to: activePunchDate || undefined,
    },
    Boolean(
      open &&
        (managerEditing || editing) &&
        canReadAttendance &&
        displayAttendance?.employee.id &&
        activePunchDate &&
        isDifferentPunchDate,
    ),
  );
  const matchedDayRecord = useMemo(() => {
    if (!displayAttendance) return null;
    if (!isDifferentPunchDate) {
      return attendanceDetail ?? displayAttendance;
    }
    return (
      (dayAttendanceQuery.data ?? []).find(
        (record) =>
          record.employee.id === displayAttendance.employee.id &&
          !record.isScheduledPlaceholder &&
          !record.id.startsWith('scheduled:'),
      ) ?? null
    );
  }, [attendanceDetail, dayAttendanceQuery.data, displayAttendance, isDifferentPunchDate]);
  const actualTimes = useMemo(() => extractActualPunchTimes(matchedDayRecord), [matchedDayRecord]);
  const { data: schedules } = useManualAttendanceWorkSchedules(
    Boolean(open && (editing || managerEditing) && displayAttendance),
  );
  const { data: branches } = useAttendanceBranchOptions(
    Boolean(
      open &&
        displayAttendance &&
        (managerEditing || (editing && requestType === 'WRONG_SCHEDULE')),
    ),
  );
  const { data: locations } = useEligibleLocations(
    open &&
      (editing || managerEditing) &&
      displayAttendance &&
      ['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(requestType)
      ? displayAttendance.employee.id
      : '',
  );
  const { data: employees } = useEmployees(
    { pageSize: 100, sortBy: 'fullName', sortOrder: 'asc' },
    Boolean(open && (editing || managerEditing) && requestType === 'FACE_UNRECOGNIZED'),
  );
  const selectedSchedule = schedules?.find((schedule) => schedule.id === workScheduleId);
  const scheduleSegmentCount =
    selectedSchedule?.secondStartTime && selectedSchedule.secondEndTime ? 2 : 1;
  const otHasTwoShifts = Boolean(
    actualTimes.hasShift2 ||
      firstItem?.manualScheduleTimes?.secondStartTime ||
      firstItem?.manualScheduleTimes?.secondEndTime,
  );
  const isLegacyMinutesOt = Boolean(
    firstItem?.type === 'OVERTIME' && firstItem?.overtimeMinutes && !firstItem?.manualScheduleTimes,
  );
  const otManualTimesError = useMemo(() => {
    const reqFields = otHasTwoShifts
      ? [otManualStart1, otManualEnd1, otManualStart2, otManualEnd2]
      : [otManualStart1, otManualEnd1];
    if (reqFields.some((v) => !isCompleteTime(v))) {
      return otHasTwoShifts
        ? 'Vui lòng điền đủ giờ đầu ca và cuối ca cho Ca 1 và Ca 2.'
        : 'Vui lòng điền đủ giờ đầu ca và cuối ca (HH:mm).';
    }
    if (timeToMinutes(otManualEnd1) <= timeToMinutes(otManualStart1)) {
      return otHasTwoShifts
        ? 'Giờ cuối Ca 1 phải sau giờ đầu Ca 1.'
        : 'Giờ cuối ca phải sau giờ đầu ca.';
    }
    if (otHasTwoShifts) {
      if (timeToMinutes(otManualEnd2) <= timeToMinutes(otManualStart2)) {
        return 'Giờ cuối Ca 2 phải sau giờ đầu Ca 2.';
      }
      if (timeToMinutes(otManualStart2) < timeToMinutes(otManualEnd1)) {
        return 'Giờ đầu Ca 2 không được trước giờ cuối Ca 1.';
      }
    }
    return '';
  }, [otHasTwoShifts, otManualEnd1, otManualEnd2, otManualStart1, otManualStart2]);

  const remainingEvidenceCount =
    (attendanceDetail?.approvalEvidencePhotos?.length ?? 0) -
    removedEvidencePhotoIndexes.length +
    evidencePhotos.length;
  const requiresSelfEditEvidence = [
    'MISSED_PUNCH',
    'WRONG_SCHEDULE',
    'LATE_ARRIVAL',
    'OVERTIME',
  ].includes(requestType);
  const attendanceEditInvalid =
    note.trim().length < 5 ||
    remainingEvidenceCount > 5 ||
    (requiresSelfEditEvidence && remainingEvidenceCount < 1) ||
    (requestType === 'MISSED_PUNCH' &&
      (!isCompleteTime(checkIn) ||
        !isCompleteTime(checkOut) ||
        timeToMinutes(checkOut) <= timeToMinutes(checkIn) ||
        ((Boolean(checkIn2.trim()) || Boolean(checkOut2.trim())) &&
          (!isCompleteTime(checkIn2) ||
            !isCompleteTime(checkOut2) ||
            timeToMinutes(checkOut2) <= timeToMinutes(checkIn2))))) ||
    (requestType === 'LATE_ARRIVAL' && !isCompleteTime(checkIn)) ||
    (requestType === 'WRONG_SCHEDULE' &&
      (!workScheduleId ||
        workScheduleBranchIds.length !== scheduleSegmentCount ||
        workScheduleBranchIds.some((id) => !id))) ||
    (['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(requestType) &&
      !branchLocationId) ||
    (requestType === 'FACE_UNRECOGNIZED' && !targetEmployeeId) ||
    (requestType === 'OVERTIME' &&
      (isLegacyMinutesOt
        ? Number(overtimeMinutes) < 1 || Number(overtimeMinutes) > 1440
        : Boolean(otManualTimesError)));
  const managerAttendanceTimeError = useMemo(() => {
    if (!managerEditing || !displayAttendance) return '';
    const fields = [checkIn, checkOut, ...(attShowShift2 ? [checkIn2, checkOut2] : [])].filter(
      (v) => v.trim().length > 0,
    );
    if (fields.some((v) => !isCompleteTime(v))) {
      return 'Vui lòng nhập đủ giờ và phút (HH:mm).';
    }
    if (
      isCompleteTime(checkIn) &&
      isCompleteTime(checkOut) &&
      timeToMinutes(checkOut) <= timeToMinutes(checkIn)
    ) {
      return 'Giờ ra ca 1 phải sau giờ vào ca 1.';
    }
    if (
      attShowShift2 &&
      isCompleteTime(checkIn2) &&
      isCompleteTime(checkOut2) &&
      timeToMinutes(checkOut2) <= timeToMinutes(checkIn2)
    ) {
      return 'Giờ ra ca 2 phải sau giờ vào ca 2.';
    }
    return '';
  }, [attShowShift2, checkIn, checkIn2, checkOut, checkOut2, displayAttendance, managerEditing]);
  const managerAttendanceInvalid =
    !attWorkDate ||
    note.trim().length < 5 ||
    Boolean(managerAttendanceTimeError) ||
    (requestType === 'OVERTIME' &&
      (isLegacyMinutesOt
        ? overtimeMinutes.trim() !== '' &&
          (Number(overtimeMinutes) < 1 || Number(overtimeMinutes) > 1440)
        : Boolean(otManualTimesError)));
  const managerLeaveDateError =
    managerEditing && leaveData && leaveStartDate && leaveEndDate && leaveEndDate < leaveStartDate
      ? 'Đến ngày phải bằng hoặc sau Từ ngày.'
      : '';
  const managerLeaveInvalid =
    !leaveStartDate ||
    !leaveEndDate ||
    Boolean(managerLeaveDateError) ||
    leaveReason.trim().length < 3;
  useEffect(() => {
    if (!open) {
      setLiveAttendance(null);
      setLiveLeave(null);
      setManagerEditing(false);
      setEditNote('');
      return;
    }
    setLiveAttendance((current) => {
      if (!current) return null;
      if (
        attendance &&
        (attendance.id === current.record.id || attendance.id === current.previousId)
      ) {
        return current;
      }
      return null;
    });
    setLiveLeave((current) => {
      if (!current) return null;
      if (leave && leave.id === current.record.id) {
        return current;
      }
      return null;
    });
  }, [open, attendance, leave]);
  useEffect(() => {
    if (requestType !== 'WRONG_SCHEDULE' || !selectedSchedule || !branches?.length) return;
    const count = selectedSchedule.secondStartTime && selectedSchedule.secondEndTime ? 2 : 1;
    setWorkScheduleBranchIds((current) =>
      Array.from({ length: count }, (_, index) => current[index] ?? branches[0]?.id ?? ''),
    );
  }, [branches, requestType, selectedSchedule]);
  useEffect(() => {
    const activeAttendance = displayAttendance;
    const activeLeave = leaveData;
    setNote(activeAttendance?.approvalRequestNote ?? '');
    const item = attendanceDetail?.approvalItems?.[0] ?? activeAttendance?.approvalItems?.[0];
    setRequestType(item?.type ?? activeAttendance?.exceptionType ?? 'OTHER');
    setAttWorkDate(activeAttendance ? activeAttendance.workDate.slice(0, 10) : '');
    setCheckIn(requestedTime(item?.proposedCheckIn));
    setCheckOut(requestedTime(item?.proposedCheckOut));
    setCheckIn2(requestedTime(item?.proposedCheckIn2));
    setCheckOut2(requestedTime(item?.proposedCheckOut2));
    setAttShowShift2(Boolean(item?.proposedCheckIn2 || item?.proposedCheckOut2));
    setOvertimeMinutes(item?.overtimeMinutes ? String(item.overtimeMinutes) : '');
    setOvertimeApprovedMinutes(
      String(item?.overtimeApprovedMinutes ?? item?.overtimeMinutes ?? ''),
    );
    const initialPunches = extractActualPunchTimes(attendanceDetail ?? activeAttendance);
    setOtManualStart1(item?.manualScheduleTimes?.startTime ?? initialPunches.in1);
    setOtManualEnd1(item?.manualScheduleTimes?.endTime ?? initialPunches.out1);
    setOtManualStart2(item?.manualScheduleTimes?.secondStartTime ?? initialPunches.in2);
    setOtManualEnd2(item?.manualScheduleTimes?.secondEndTime ?? initialPunches.out2);
    setWorkScheduleId(item?.workScheduleId ?? '');
    setWorkScheduleBranchIds(item?.workScheduleBranchIds ?? []);
    setBranchLocationId(item?.branchLocationId ?? '');
    setTargetEmployeeId(item?.targetEmployeeId ?? '');
    setEvidencePhotos([]);
    setRemovedEvidencePhotoIndexes([]);
    setCompressingPhotos(false);
    setLeaveTypeId(activeLeave?.leaveType?.id ?? '');
    setLeaveReason(activeLeave?.reason ?? '');
    setLeaveStartDate(
      activeLeave ? new Date(activeLeave.startDate).toISOString().slice(0, 10) : '',
    );
    setLeaveEndDate(activeLeave ? new Date(activeLeave.endDate).toISOString().slice(0, 10) : '');
    setLeavePhotos([]);
    setReviewNote('');
    setEditing(false);
    setManagerEditing(false);
    setEditNote('');
    setConfirmDeleteAttendanceOpen(false);
    setAttendanceDetailOpen(false);
    editedTimeFieldsRef.current = {
      in1: false,
      out1: false,
      in2: false,
      out2: false,
    };
    submittingRef.current = false;
  }, [open, displayAttendance, attendanceDetail?.approvalItems, leaveData]);
  useEffect(() => {
    if (!open || (!managerEditing && !editing) || !displayAttendance) return;
    if (isDifferentPunchDate && dayAttendanceQuery.isLoading) return;

    const item = firstItem;
    const savedIn1 = isDifferentPunchDate ? '' : requestedTime(item?.proposedCheckIn);
    const savedOut1 = isDifferentPunchDate ? '' : requestedTime(item?.proposedCheckOut);
    const savedIn2 = isDifferentPunchDate ? '' : requestedTime(item?.proposedCheckIn2);
    const savedOut2 = isDifferentPunchDate ? '' : requestedTime(item?.proposedCheckOut2);

    if (!editedTimeFieldsRef.current.in1) {
      setCheckIn(savedIn1 || actualTimes.in1);
    }
    if (!editedTimeFieldsRef.current.out1) {
      setCheckOut(savedOut1 || actualTimes.out1);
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
      setAttShowShift2(true);
    }
  }, [
    actualTimes.hasShift2,
    actualTimes.in1,
    actualTimes.in2,
    actualTimes.out1,
    actualTimes.out2,
    dayAttendanceQuery.isLoading,
    displayAttendance,
    editing,
    firstItem,
    isDifferentPunchDate,
    managerEditing,
    open,
  ]);
  const openManagerEdit = () => {
    setEditNote('');
    editedTimeFieldsRef.current = {
      in1: false,
      out1: false,
      in2: false,
      out2: false,
    };
    if (displayAttendance) {
      const item = firstItem;
      const currentActual = extractActualPunchTimes(attendanceDetail ?? displayAttendance);
      const nextIn1 = requestedTime(item?.proposedCheckIn) || currentActual.in1;
      const nextOut1 = requestedTime(item?.proposedCheckOut) || currentActual.out1;
      const nextIn2 = requestedTime(item?.proposedCheckIn2) || currentActual.in2;
      const nextOut2 = requestedTime(item?.proposedCheckOut2) || currentActual.out2;
      setRequestType(item?.type ?? displayAttendance.exceptionType ?? 'OTHER');
      setAttWorkDate(displayAttendance.workDate.slice(0, 10));
      setCheckIn(nextIn1);
      setCheckOut(nextOut1);
      setCheckIn2(nextIn2);
      setCheckOut2(nextOut2);
      setAttShowShift2(Boolean(nextIn2 || nextOut2));
      setOvertimeMinutes(
        item?.overtimeMinutes !== undefined && item?.overtimeMinutes !== null
          ? String(item.overtimeMinutes)
          : '',
      );
      setWorkScheduleId(item?.workScheduleId ?? '');
      setWorkScheduleBranchIds(item?.workScheduleBranchIds ?? []);
      setBranchLocationId(item?.branchLocationId ?? '');
      setTargetEmployeeId(item?.targetEmployeeId ?? '');
      setNote(displayAttendance.approvalRequestNote ?? '');
    } else if (leaveData) {
      setLeaveTypeId(leaveData.leaveType.id);
      setLeaveStartDate(new Date(leaveData.startDate).toISOString().slice(0, 10));
      setLeaveEndDate(new Date(leaveData.endDate).toISOString().slice(0, 10));
      setLeaveReason(leaveData.reason ?? '');
    }
    setManagerEditing(true);
  };
  const saveManagerAttendance = () => {
    if (
      !displayAttendance ||
      managerAttendanceInvalid ||
      submittingRef.current ||
      updateWorkApproval.isPending
    ) {
      return;
    }
    const prevItem = firstItem;
    const isLocationIncident = [
      'GPS_UNAVAILABLE',
      'GPS_PERMISSION_DENIED',
      'OUTSIDE_GEOFENCE',
    ].includes(requestType);
    const cleanedBranchIds = workScheduleBranchIds.filter(Boolean);
    const nextOt =
      overtimeMinutes.trim() !== '' && !Number.isNaN(Number(overtimeMinutes))
        ? Number(overtimeMinutes)
        : null;

    const payload: UpdateWorkApprovalRequestInput = {
      exceptionType: requestType,
      workDate: attWorkDate,
      reason: note.trim(),
      editNote: editNote.trim() || null,
    };

    if (workScheduleId) {
      payload.workScheduleId = workScheduleId;
    } else if (prevItem?.workScheduleId) {
      payload.workScheduleId = null;
    }

    if (isLocationIncident && (locations?.length ?? 0) > 0) {
      if (branchLocationId) {
        payload.branchLocationId = branchLocationId;
      } else if (prevItem?.branchLocationId) {
        payload.branchLocationId = null;
      }
    } else if (cleanedBranchIds.length > 0) {
      payload.workScheduleBranchIds = cleanedBranchIds;
    } else if (prevItem?.workScheduleBranchIds?.length) {
      payload.workScheduleBranchIds = [];
    }

    if (requestType === 'FACE_UNRECOGNIZED') {
      payload.targetEmployeeId = targetEmployeeId || null;
    } else if (prevItem?.targetEmployeeId) {
      payload.targetEmployeeId = null;
    }

    const anyTimeEdited =
      editedTimeFieldsRef.current.in1 ||
      editedTimeFieldsRef.current.out1 ||
      editedTimeFieldsRef.current.in2 ||
      editedTimeFieldsRef.current.out2;
    const prevHadProposedTimes = Boolean(
      prevItem?.proposedCheckIn ||
        prevItem?.proposedCheckOut ||
        prevItem?.proposedCheckIn2 ||
        prevItem?.proposedCheckOut2,
    );
    const shouldIncludeProposedTimes =
      anyTimeEdited ||
      prevHadProposedTimes ||
      requestType === 'MISSED_PUNCH' ||
      (attShowShift2 &&
        (isCompleteTime(checkIn2) || isCompleteTime(checkOut2)) &&
        !actualTimes.hasShift2);

    if (requestType === 'LATE_ARRIVAL') {
      if (editedTimeFieldsRef.current.in1 || prevItem?.proposedCheckIn) {
        payload.proposedCheckIn = isCompleteTime(checkIn)
          ? (requestedDateTime(attWorkDate, checkIn) ?? null)
          : null;
      }
      payload.proposedCheckOut = null;
      payload.proposedCheckIn2 = null;
      payload.proposedCheckOut2 = null;
    } else if (shouldIncludeProposedTimes) {
      payload.proposedCheckIn = isCompleteTime(checkIn)
        ? (requestedDateTime(attWorkDate, checkIn) ?? null)
        : null;
      payload.proposedCheckOut = isCompleteTime(checkOut)
        ? (requestedDateTime(attWorkDate, checkOut) ?? null)
        : null;
      payload.proposedCheckIn2 =
        attShowShift2 && isCompleteTime(checkIn2)
          ? (requestedDateTime(attWorkDate, checkIn2) ?? null)
          : null;
      payload.proposedCheckOut2 =
        attShowShift2 && isCompleteTime(checkOut2)
          ? (requestedDateTime(attWorkDate, checkOut2) ?? null)
          : null;
    }

    if (requestType === 'OVERTIME' && !isLegacyMinutesOt) {
      payload.manualScheduleTimes = {
        startTime: otManualStart1.trim(),
        endTime: otManualEnd1.trim(),
        ...(otHasTwoShifts
          ? {
              secondStartTime: otManualStart2.trim(),
              secondEndTime: otManualEnd2.trim(),
            }
          : {}),
      };
      payload.overtimeMinutes = null;
    } else if (nextOt !== null) {
      payload.overtimeMinutes = nextOt;
    } else if (prevItem?.overtimeMinutes != null) {
      payload.overtimeMinutes = null;
    }

    const currentId = displayAttendance.id;
    submittingRef.current = true;
    updateWorkApproval.mutate(
      {
        source: 'ATTENDANCE',
        id: currentId,
        payload,
      },
      {
        onSuccess: (updated) => {
          const nextRecord = unifiedItemToAttendanceRecord(updated);
          setLiveAttendance({
            record: nextRecord,
            previousId: updated.previousId ?? currentId,
            updatedAt: Date.now(),
          });
          onUpdated?.(updated);
          setManagerEditing(false);
          setEditNote('');
        },
        onSettled: () => {
          submittingRef.current = false;
        },
      },
    );
  };
  const saveManagerLeave = () => {
    if (
      !leaveData ||
      managerLeaveInvalid ||
      submittingRef.current ||
      updateWorkApproval.isPending
    ) {
      return;
    }
    const payload: UpdateWorkApprovalRequestInput = {
      leaveTypeId: leaveTypeId || leaveData.leaveType.id,
      startDate: leaveStartDate,
      endDate: leaveEndDate,
      reason: leaveReason.trim(),
      editNote: editNote.trim() || null,
    };
    submittingRef.current = true;
    updateWorkApproval.mutate(
      {
        source: 'LEAVE',
        id: leaveData.id,
        payload,
      },
      {
        onSuccess: (updated) => {
          setLiveLeave({
            record: unifiedItemToLeaveRequest(updated),
            updatedAt: Date.now(),
          });
          onUpdated?.(updated);
          setManagerEditing(false);
          setEditNote('');
        },
        onSettled: () => {
          submittingRef.current = false;
        },
      },
    );
  };
  const saveEdit = () => {
    if (submittingRef.current || updateRequest.isPending) return;
    if (!attendance || note.trim().length < 5) return;
    const type = requestType as ApprovalRequestPayload['exceptionType'];
    if (type === 'MISSED_PUNCH' && !checkIn && !checkOut && !checkIn2 && !checkOut2) return;
    if (type === 'LATE_ARRIVAL' && !isCompleteTime(checkIn)) return;
    if (type === 'WRONG_SCHEDULE' && (!workScheduleId || workScheduleBranchIds.some((id) => !id)))
      return;
    if (
      ['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(type) &&
      !branchLocationId
    )
      return;
    if (type === 'FACE_UNRECOGNIZED' && !targetEmployeeId) return;
    if (
      type === 'OVERTIME' &&
      (isLegacyMinutesOt ? Number(overtimeMinutes) < 1 : Boolean(otManualTimesError))
    )
      return;
    const workDate = attendance.workDate.slice(0, 10);
    submittingRef.current = true;
    updateRequest.mutate(
      {
        employeeId: attendance.employee.id,
        attendanceId: attendance.id,
        workDate,
        action: 'REVIEW',
        exceptionType: type,
        note: note.trim(),
        proposedCheckIn:
          type === 'MISSED_PUNCH' || type === 'LATE_ARRIVAL'
            ? requestedDateTime(workDate, checkIn)
            : undefined,
        proposedCheckOut:
          type === 'MISSED_PUNCH' ? requestedDateTime(workDate, checkOut) : undefined,
        proposedCheckIn2:
          type === 'MISSED_PUNCH' ? requestedDateTime(workDate, checkIn2) : undefined,
        proposedCheckOut2:
          type === 'MISSED_PUNCH' ? requestedDateTime(workDate, checkOut2) : undefined,
        overtimeMinutes:
          type === 'OVERTIME' && isLegacyMinutesOt ? Number(overtimeMinutes) : undefined,
        manualScheduleTimes:
          type === 'OVERTIME' && !isLegacyMinutesOt
            ? {
                startTime: otManualStart1.trim(),
                endTime: otManualEnd1.trim(),
                ...(otHasTwoShifts
                  ? {
                      secondStartTime: otManualStart2.trim(),
                      secondEndTime: otManualEnd2.trim(),
                    }
                  : {}),
              }
            : undefined,
        workScheduleId: type === 'WRONG_SCHEDULE' ? workScheduleId : undefined,
        workScheduleBranchIds: type === 'WRONG_SCHEDULE' ? workScheduleBranchIds : undefined,
        branchLocationId: ['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(
          type,
        )
          ? branchLocationId
          : undefined,
        targetEmployeeId: type === 'FACE_UNRECOGNIZED' ? targetEmployeeId : undefined,
        evidencePhotos: evidencePhotos.length ? evidencePhotos : undefined,
        removeEvidencePhotoIndexes: removedEvidencePhotoIndexes.length
          ? removedEvidencePhotoIndexes
          : undefined,
      },
      {
        onSuccess: () => {
          setEditing(false);
          setEvidencePhotos([]);
          setRemovedEvidencePhotoIndexes([]);
        },
        onSettled: () => {
          submittingRef.current = false;
        },
      },
    );
  };
  const decide = (decision: 'APPROVED' | 'REJECTED' | 'NEEDS_MORE_INFO' | 'CANCEL_APPROVAL') => {
    if (!displayAttendance || submittingRef.current || reviewRequest.isPending) return;
    submittingRef.current = true;
    reviewRequest.mutate(
      {
        id: displayAttendance.id,
        ...(decision === 'CANCEL_APPROVAL' ? { cancelApproval: true } : { decision }),
        note: reviewNote.trim() || undefined,
        ...(decision === 'APPROVED' &&
        ((firstItem?.type !== 'LATE_ARRIVAL' &&
          (firstItem?.type === 'MISSED_PUNCH' ||
            firstItem?.proposedCheckIn ||
            firstItem?.proposedCheckOut ||
            firstItem?.proposedCheckIn2 ||
            firstItem?.proposedCheckOut2)) ||
          (firstItem?.type === 'LATE_ARRIVAL' &&
            Boolean(
              firstItem?.proposedCheckOut ||
                firstItem?.proposedCheckIn2 ||
                firstItem?.proposedCheckOut2,
            )))
          ? {
              proposedCheckIn:
                firstItem?.type === 'OVERTIME' &&
                !isLegacyMinutesOt &&
                firstItem?.proposedCheckIn &&
                isCompleteTime(otManualStart1)
                  ? requestedDateTime(
                      displayAttendance.workDate.slice(0, 10),
                      otManualStart1.trim(),
                    )
                  : firstItem?.proposedCheckIn,
              proposedCheckOut:
                firstItem?.type === 'OVERTIME' &&
                !isLegacyMinutesOt &&
                firstItem?.proposedCheckOut &&
                isCompleteTime(otManualEnd1)
                  ? requestedDateTime(displayAttendance.workDate.slice(0, 10), otManualEnd1.trim())
                  : firstItem?.proposedCheckOut,
              proposedCheckIn2:
                firstItem?.type === 'OVERTIME' &&
                !isLegacyMinutesOt &&
                otHasTwoShifts &&
                firstItem?.proposedCheckIn2 &&
                isCompleteTime(otManualStart2)
                  ? requestedDateTime(
                      displayAttendance.workDate.slice(0, 10),
                      otManualStart2.trim(),
                    )
                  : firstItem?.proposedCheckIn2,
              proposedCheckOut2:
                firstItem?.type === 'OVERTIME' &&
                !isLegacyMinutesOt &&
                otHasTwoShifts &&
                firstItem?.proposedCheckOut2 &&
                isCompleteTime(otManualEnd2)
                  ? requestedDateTime(displayAttendance.workDate.slice(0, 10), otManualEnd2.trim())
                  : firstItem?.proposedCheckOut2,
              ...(firstItem?.type === 'MISSED_PUNCH'
                ? {
                    missingPunchPenalty:
                      firstItem.missingPunchPenalty ?? displayAttendance.missingPunchPenalty ?? 0,
                  }
                : {}),
            }
          : {}),
        ...(decision === 'APPROVED' && firstItem?.type === 'WRONG_SCHEDULE'
          ? {
              workScheduleId: firstItem.workScheduleId,
              workScheduleBranchIds: firstItem.workScheduleBranchIds,
            }
          : {}),
        ...(decision === 'APPROVED' &&
        ['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(
          firstItem?.type ?? '',
        )
          ? { branchLocationId: firstItem?.branchLocationId }
          : {}),
        ...(decision === 'APPROVED' && firstItem?.type === 'FACE_UNRECOGNIZED'
          ? { targetEmployeeId: firstItem.targetEmployeeId }
          : {}),
        ...(decision === 'APPROVED' && firstItem?.type === 'OVERTIME'
          ? isLegacyMinutesOt
            ? {
                overtimeApprovedMinutes: Number(
                  overtimeApprovedMinutes || firstItem.overtimeMinutes || 0,
                ),
              }
            : {
                manualScheduleTimes: {
                  startTime: otManualStart1.trim(),
                  endTime: otManualEnd1.trim(),
                  ...(otHasTwoShifts
                    ? {
                        secondStartTime: otManualStart2.trim(),
                        secondEndTime: otManualEnd2.trim(),
                      }
                    : {}),
                },
              }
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
  const decideLeaveRequest = (
    decision: 'APPROVED' | 'REJECTED' | 'NEEDS_MORE_INFO' | 'CANCEL_APPROVAL',
  ) => {
    if (!leaveData || submittingRef.current || decideLeave.isPending) return;
    submittingRef.current = true;
    decideLeave.mutate(
      { decision, comment: reviewNote.trim() || undefined },
      {
        onSuccess: () => onOpenChange(false),
        onError: () => {
          submittingRef.current = false;
        },
      },
    );
  };
  const notedApprovalItems = (displayAttendance?.approvalItems ?? []).filter((item) =>
    Boolean(item.note?.trim()),
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-5xl overflow-y-auto p-6">
        <div className="flex items-center justify-between gap-4">
          <DialogTitle>{leave ? 'Chi tiết phiếu duyệt' : 'Chi tiết phiếu duyệt'}</DialogTitle>
          <DialogDescription className="sr-only">
            Xem thông tin, chỉnh sửa hoặc phê duyệt phiếu yêu cầu.
          </DialogDescription>
          <div className="flex items-center gap-2">
            {canDeleteAttendance ? (
              <Button
                type="button"
                variant="danger"
                size="sm"
                aria-label={canWithdrawAttendance ? 'Rút đơn' : 'Xóa'}
                title={canWithdrawAttendance ? 'Rút đơn' : 'Xóa'}
                disabled={isRemovingAttendance}
                onClick={() => setConfirmDeleteAttendanceOpen(true)}
              >
                <Trash2 className="size-4" /> {canWithdrawAttendance ? 'Rút đơn' : 'Xóa'}
              </Button>
            ) : null}
            {canDeleteLeave ? (
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={deleteLeave.isPending}
                onClick={() => {
                  if (window.confirm('Xóa phiếu này? Lịch sử thao tác sẽ được giữ lại.')) {
                    deleteLeave.mutate(leaveData!.id, {
                      onSuccess: () => onOpenChange(false),
                    });
                  }
                }}
              >
                <Trash2 />
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Đóng chi tiết phiếu duyệt"
              title="Đóng"
              onClick={() => onOpenChange(false)}
            >
              <X />
            </Button>
          </div>
        </div>
        {displayAttendance ? (
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(18rem,1fr)]">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas/50 p-4">
                <div>
                  <p className="font-semibold">{displayAttendance.employee.fullName}</p>
                  <p className="text-sm text-ink-muted">
                    Chấm công ngày {formatVnDate(displayAttendance.workDate)}
                  </p>
                </div>
                {status ? <StatusBadge status={status} /> : null}
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setAttendanceDetailOpen(true)}
              >
                <Clock3 /> Xem chấm công
              </Button>
              <section className="space-y-3 rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">
                    {displayAttendance.approvalItems?.length
                      ? `Đơn xin ${ATTENDANCE_REASON[displayAttendance.approvalItems[0].type]?.toLocaleLowerCase('vi-VN') ?? 'chấm công'}`
                      : 'Đơn xin chấm công'}
                  </h3>
                  {canManagerEditAttendance && !managerEditing ? (
                    <Button type="button" size="sm" variant="secondary" onClick={openManagerEdit}>
                      <Pencil className="size-3.5" /> Sửa đơn
                    </Button>
                  ) : null}
                </div>
                {managerEditing ? (
                  <div className="space-y-3 border-t border-border pt-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="att-mgr-type">Loại đơn</Label>
                        <Select
                          id="att-mgr-type"
                          className="mt-1"
                          value={requestType}
                          onChange={(event) => setRequestType(event.target.value)}
                        >
                          <option value="WRONG_SCHEDULE">Đổi / bổ sung ca</option>
                          <option value="MISSED_PUNCH">Quên chấm công</option>
                          <option value="LATE_ARRIVAL">Xin đi muộn</option>
                          <option value="OVERTIME">Làm thêm giờ</option>
                          <option value="OUTSIDE_GEOFENCE">Ngoài điểm chấm công</option>
                          <option value="GPS_UNAVAILABLE">Lỗi GPS</option>
                          <option value="GPS_PERMISSION_DENIED">Chưa cấp quyền GPS</option>
                          <option value="CAMERA_PERMISSION_DENIED">Không cấp quyền camera</option>
                          <option value="FACE_UNRECOGNIZED">Lỗi nhận diện</option>
                          <option value="MANUAL_ATTENDANCE">Chấm công thủ công</option>
                          <option value="OTHER">Lý do khác</option>
                        </Select>
                      </div>
                      <div>
                        <Label htmlFor="att-mgr-date">Ngày áp dụng</Label>
                        <Input
                          id="att-mgr-date"
                          type="date"
                          className="mt-1"
                          value={attWorkDate}
                          onChange={(event) => {
                            editedTimeFieldsRef.current = {
                              in1: false,
                              out1: false,
                              in2: false,
                              out2: false,
                            };
                            setAttWorkDate(event.target.value);
                          }}
                        />
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="att-mgr-schedule">Ca làm</Label>
                        <Select
                          id="att-mgr-schedule"
                          className="mt-1"
                          value={workScheduleId}
                          onChange={(event) => {
                            const nextId = event.target.value;
                            setWorkScheduleId(nextId);
                            const matched = schedules?.find((s) => s.id === nextId);
                            if (matched?.secondStartTime && matched?.secondEndTime) {
                              setAttShowShift2(true);
                            }
                          }}
                        >
                          <option value="">
                            {displayAttendance.manualWorkScheduleName ||
                              displayAttendance.workScheduleName ||
                              '— Giữ nguyên / chọn ca —'}
                          </option>
                          {firstItem?.workScheduleId &&
                          !(schedules ?? []).some((s) => s.id === firstItem.workScheduleId) ? (
                            <option value={firstItem.workScheduleId}>
                              {firstItem.workScheduleName ??
                                displayAttendance.manualWorkScheduleName ??
                                displayAttendance.workScheduleName ??
                                firstItem.workScheduleId}
                            </option>
                          ) : null}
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
                        <Label htmlFor="att-mgr-branch1">
                          {scheduleSegmentCount === 2 ? 'Chi nhánh ca 1' : 'Chi nhánh'}
                        </Label>
                        {['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(
                          requestType,
                        ) && (locations?.length ?? 0) > 0 ? (
                          <Select
                            id="att-mgr-branch1"
                            className="mt-1"
                            value={branchLocationId}
                            onChange={(event) => setBranchLocationId(event.target.value)}
                          >
                            <option value="">
                              {displayAttendance.attendanceBranchName || '— Chọn địa điểm —'}
                            </option>
                            {(locations ?? []).map((location) => (
                              <option key={location.id} value={location.id}>
                                {location.branchName}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <Select
                            id="att-mgr-branch1"
                            className="mt-1"
                            value={workScheduleBranchIds[0] ?? ''}
                            onChange={(event) => {
                              const nextBranch = event.target.value;
                              setWorkScheduleBranchIds((current) => [
                                nextBranch,
                                ...current.slice(1),
                              ]);
                            }}
                          >
                            <option value="">
                              {displayAttendance.attendanceBranchName || '— Giữ nguyên / chọn —'}
                            </option>
                            {(branches ?? []).map((branch) => (
                              <option key={branch.id} value={branch.id}>
                                {branch.name}
                              </option>
                            ))}
                          </Select>
                        )}
                      </div>
                    </div>

                    {scheduleSegmentCount === 2 ? (
                      <div>
                        <Label htmlFor="att-mgr-branch2">Chi nhánh ca 2</Label>
                        <Select
                          id="att-mgr-branch2"
                          className="mt-1"
                          value={workScheduleBranchIds[1] ?? ''}
                          onChange={(event) => {
                            const nextBranch2 = event.target.value;
                            setWorkScheduleBranchIds((current) => [current[0] ?? '', nextBranch2]);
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

                    {requestType === 'FACE_UNRECOGNIZED' ? (
                      <div>
                        <Label htmlFor="att-mgr-target-emp">Nhân viên cần gắn lượt chấm</Label>
                        <Select
                          id="att-mgr-target-emp"
                          className="mt-1"
                          value={targetEmployeeId}
                          onChange={(event) => setTargetEmployeeId(event.target.value)}
                        >
                          <option value="">— Chọn nhân viên —</option>
                          {(employees?.items ?? []).map((employee) => (
                            <option key={employee.id} value={employee.id}>
                              {employee.fullName} · {employee.employeeNo}
                            </option>
                          ))}
                        </Select>
                      </div>
                    ) : null}

                    {requestType === 'LATE_ARRIVAL' ? (
                      <div className="text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Label htmlFor="att-mgr-late-in">Giờ vào dự kiến</Label>
                          {actualTimes.in1 ? (
                            <span className="text-xs tabular-nums text-ink-muted">
                              Chấm thật: {actualTimes.in1}
                            </span>
                          ) : null}
                        </div>
                        <TimeInput
                          id="att-mgr-late-in"
                          className="mt-1"
                          aria-label="Giờ vào dự kiến"
                          showSeconds={false}
                          value={checkIn}
                          onChange={(val) => {
                            editedTimeFieldsRef.current.in1 = true;
                            setCheckIn(val);
                          }}
                        />
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="rounded-xl border border-border bg-canvas/30 p-3">
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-medium text-ink-muted">Giờ vào / ra Ca 1</p>
                            {formatActualShiftHint(actualTimes.in1, actualTimes.out1) ? (
                              <span className="text-xs tabular-nums text-ink-muted">
                                {formatActualShiftHint(actualTimes.in1, actualTimes.out1)}
                              </span>
                            ) : null}
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div className="text-sm">
                              <Label htmlFor="att-mgr-in1">Giờ vào 1</Label>
                              <TimeInput
                                id="att-mgr-in1"
                                className="mt-1"
                                aria-label="Giờ vào 1"
                                showSeconds={false}
                                value={checkIn}
                                onChange={(val) => {
                                  editedTimeFieldsRef.current.in1 = true;
                                  setCheckIn(val);
                                }}
                              />
                            </div>
                            <div className="text-sm">
                              <Label htmlFor="att-mgr-out1">Giờ ra 1</Label>
                              <TimeInput
                                id="att-mgr-out1"
                                className="mt-1"
                                aria-label="Giờ ra 1"
                                showSeconds={false}
                                value={checkOut}
                                onChange={(val) => {
                                  editedTimeFieldsRef.current.out1 = true;
                                  setCheckOut(val);
                                }}
                              />
                            </div>
                          </div>
                        </div>

                        {attShowShift2 ? (
                          <div className="rounded-xl border border-dashed border-border bg-canvas/20 p-3">
                            <div className="mb-2 flex items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-xs font-medium text-ink-muted">
                                  Giờ vào / ra Ca 2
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
                                  setAttShowShift2(false);
                                  setCheckIn2('');
                                  setCheckOut2('');
                                }}
                              >
                                <Trash2 className="size-3.5" /> Xóa ca 2
                              </Button>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                              <div className="text-sm">
                                <Label htmlFor="att-mgr-in2">Giờ vào 2</Label>
                                <TimeInput
                                  id="att-mgr-in2"
                                  className="mt-1"
                                  aria-label="Giờ vào 2"
                                  showSeconds={false}
                                  value={checkIn2}
                                  onChange={(val) => {
                                    editedTimeFieldsRef.current.in2 = true;
                                    setCheckIn2(val);
                                  }}
                                />
                              </div>
                              <div className="text-sm">
                                <Label htmlFor="att-mgr-out2">Giờ ra 2</Label>
                                <TimeInput
                                  id="att-mgr-out2"
                                  className="mt-1"
                                  aria-label="Giờ ra 2"
                                  showSeconds={false}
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
                              onClick={() => setAttShowShift2(true)}
                            >
                              <Plus className="size-3.5" /> Thêm ca 2
                            </Button>
                          </div>
                        )}
                      </div>
                    )}

                    {requestType === 'OVERTIME' ? (
                      isLegacyMinutesOt ? (
                        <div>
                          <Label htmlFor="att-mgr-ot">Số phút tăng ca</Label>
                          <Input
                            id="att-mgr-ot"
                            className="mt-1"
                            type="number"
                            min="0"
                            max="1440"
                            value={overtimeMinutes}
                            onChange={(event) => setOvertimeMinutes(event.target.value)}
                          />
                        </div>
                      ) : otHasTwoShifts ? (
                        <div className="space-y-3">
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <Label htmlFor="att-mgr-ot-s1-in">Đầu ca 1 *</Label>
                              <TimeInput
                                id="att-mgr-ot-s1-in"
                                showSeconds={false}
                                className="mt-1 h-10"
                                value={otManualStart1}
                                onChange={setOtManualStart1}
                              />
                            </div>
                            <div>
                              <Label htmlFor="att-mgr-ot-s1-out">Cuối ca 1 *</Label>
                              <TimeInput
                                id="att-mgr-ot-s1-out"
                                showSeconds={false}
                                className="mt-1 h-10"
                                value={otManualEnd1}
                                onChange={setOtManualEnd1}
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <Label htmlFor="att-mgr-ot-s2-in">Đầu ca 2 *</Label>
                              <TimeInput
                                id="att-mgr-ot-s2-in"
                                showSeconds={false}
                                className="mt-1 h-10"
                                value={otManualStart2}
                                onChange={setOtManualStart2}
                              />
                            </div>
                            <div>
                              <Label htmlFor="att-mgr-ot-s2-out">Cuối ca 2 *</Label>
                              <TimeInput
                                id="att-mgr-ot-s2-out"
                                showSeconds={false}
                                className="mt-1 h-10"
                                value={otManualEnd2}
                                onChange={setOtManualEnd2}
                              />
                            </div>
                          </div>
                          {otManualTimesError ? (
                            <p className="text-xs text-rose-600">{otManualTimesError}</p>
                          ) : null}
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <Label htmlFor="att-mgr-ot-in">Đầu ca *</Label>
                              <TimeInput
                                id="att-mgr-ot-in"
                                showSeconds={false}
                                className="mt-1 h-10"
                                value={otManualStart1}
                                onChange={setOtManualStart1}
                              />
                            </div>
                            <div>
                              <Label htmlFor="att-mgr-ot-out">Cuối ca *</Label>
                              <TimeInput
                                id="att-mgr-ot-out"
                                showSeconds={false}
                                className="mt-1 h-10"
                                value={otManualEnd1}
                                onChange={setOtManualEnd1}
                              />
                            </div>
                          </div>
                          {otManualTimesError ? (
                            <p className="text-xs text-rose-600">{otManualTimesError}</p>
                          ) : null}
                        </div>
                      )
                    ) : null}

                    {managerAttendanceTimeError ? (
                      <p className="text-xs text-rose-600">{managerAttendanceTimeError}</p>
                    ) : null}

                    <div>
                      <Label htmlFor="att-mgr-note">Nội dung / Lý do</Label>
                      <Textarea
                        id="att-mgr-note"
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                        className="mt-1 min-h-20"
                        maxLength={1000}
                      />
                    </div>

                    <div>
                      <Label htmlFor="att-mgr-edit-note">Ghi chú chỉnh sửa (tùy chọn)</Label>
                      <Input
                        id="att-mgr-edit-note"
                        className="mt-1"
                        maxLength={300}
                        placeholder="Ví dụ: Sửa lại ngày và ca theo lịch phân ca thực tế"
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
                        disabled={managerAttendanceInvalid || updateWorkApproval.isPending}
                        onClick={saveManagerAttendance}
                      >
                        {updateWorkApproval.isPending ? 'Đang lưu…' : 'Lưu thay đổi'}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="grid gap-3 text-sm sm:grid-cols-2">
                      <div>
                        <p className="text-xs text-ink-muted">Thời gian xin</p>
                        <p className="font-medium">{formatVnDate(displayAttendance.workDate)}</p>
                        {displayAttendance.approvalItems?.map((item, index) =>
                          attendanceItemDetail(item) ? (
                            <p key={`${item.type}-time-${index}`} className="mt-1 text-ink-muted">
                              {attendanceItemDetail(item)}
                            </p>
                          ) : null,
                        )}
                      </div>
                      {displayAttendance.attendanceBranchName ||
                      displayAttendance.manualWorkScheduleName ||
                      displayAttendance.workScheduleName ? (
                        <div className="space-y-1">
                          {displayAttendance.attendanceBranchName ? (
                            <div>
                              <p className="text-xs text-ink-muted">Chi nhánh</p>
                              <p className="font-medium">
                                {displayAttendance.attendanceBranchName}
                              </p>
                            </div>
                          ) : null}
                          {displayAttendance.manualWorkScheduleName ||
                          displayAttendance.workScheduleName ? (
                            <div>
                              <p className="text-xs text-ink-muted">Ca làm</p>
                              <p className="font-medium">
                                {displayAttendance.manualWorkScheduleName ??
                                  displayAttendance.workScheduleName}
                              </p>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                    <div>
                      <p className="text-sm font-medium">Nội dung</p>
                      <p className="mt-1 whitespace-pre-wrap text-sm text-ink-muted">
                        {displayAttendance.approvalRequestNote || '—'}
                      </p>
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
                  </>
                )}
              </section>
              {notedApprovalItems.length > 0 ? (
                <div className="space-y-2">
                  {notedApprovalItems.map((item, index) => (
                    <div
                      key={`${item.type}-${index}`}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4"
                    >
                      <p className="text-sm text-ink-muted">{item.note}</p>
                    </div>
                  ))}
                </div>
              ) : null}
              {displayAttendance.approvalReviewNote ? (
                <p className="text-sm text-ink-muted">
                  Phản hồi: {displayAttendance.approvalReviewNote}
                </p>
              ) : null}
              {canEditAttendance ? (
                <section className="rounded-xl border border-border p-4">
                  {!editing ? (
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
                        const currentActual = extractActualPunchTimes(
                          attendanceDetail ?? displayAttendance,
                        );
                        setCheckIn(requestedTime(firstItem?.proposedCheckIn) || currentActual.in1);
                        setCheckOut(
                          requestedTime(firstItem?.proposedCheckOut) || currentActual.out1,
                        );
                        setCheckIn2(
                          requestedTime(firstItem?.proposedCheckIn2) || currentActual.in2,
                        );
                        setCheckOut2(
                          requestedTime(firstItem?.proposedCheckOut2) || currentActual.out2,
                        );
                        setEditing(true);
                      }}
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
                      {requestType === 'MISSED_PUNCH' ? (
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="text-sm">
                            <span className="block">Giờ vào 1</span>
                            <TimeInput
                              className="mt-1"
                              aria-label="Giờ vào 1"
                              showSeconds={false}
                              value={checkIn}
                              onChange={(val) => {
                                editedTimeFieldsRef.current.in1 = true;
                                setCheckIn(val);
                              }}
                            />
                          </div>
                          <div className="text-sm">
                            <span className="block">Giờ ra 1</span>
                            <TimeInput
                              className="mt-1"
                              aria-label="Giờ ra 1"
                              showSeconds={false}
                              value={checkOut}
                              onChange={(val) => {
                                editedTimeFieldsRef.current.out1 = true;
                                setCheckOut(val);
                              }}
                            />
                          </div>
                          <div className="text-sm">
                            <span className="block">Giờ vào 2</span>
                            <TimeInput
                              className="mt-1"
                              aria-label="Giờ vào 2"
                              showSeconds={false}
                              value={checkIn2}
                              onChange={(val) => {
                                editedTimeFieldsRef.current.in2 = true;
                                setCheckIn2(val);
                              }}
                            />
                          </div>
                          <div className="text-sm">
                            <span className="block">Giờ ra 2</span>
                            <TimeInput
                              className="mt-1"
                              aria-label="Giờ ra 2"
                              showSeconds={false}
                              value={checkOut2}
                              onChange={(val) => {
                                editedTimeFieldsRef.current.out2 = true;
                                setCheckOut2(val);
                              }}
                            />
                          </div>
                        </div>
                      ) : null}
                      {requestType === 'LATE_ARRIVAL' ? (
                        <div className="text-sm">
                          <span className="block">Giờ dự kiến đến *</span>
                          <TimeInput
                            className="mt-1"
                            aria-label="Giờ dự kiến đến"
                            showSeconds={false}
                            required
                            value={checkIn}
                            onChange={(val) => {
                              editedTimeFieldsRef.current.in1 = true;
                              setCheckIn(val);
                            }}
                          />
                        </div>
                      ) : null}
                      {requestType === 'WRONG_SCHEDULE' ? (
                        <div className="space-y-3">
                          <label className="block text-sm">
                            Ca muốn đổi sang
                            <Select
                              className="mt-1"
                              value={workScheduleId}
                              onChange={(event) => setWorkScheduleId(event.target.value)}
                            >
                              <option value="">Chọn ca</option>
                              {(schedules ?? []).map((schedule) => (
                                <option key={schedule.id} value={schedule.id}>
                                  {schedule.name} · {schedule.startTime}–{schedule.endTime}
                                  {schedule.secondStartTime && schedule.secondEndTime
                                    ? ` · ${schedule.secondStartTime}–${schedule.secondEndTime}`
                                    : ''}
                                </option>
                              ))}
                            </Select>
                          </label>
                          <div
                            className={
                              scheduleSegmentCount === 2 ? 'grid gap-3 sm:grid-cols-2' : 'space-y-3'
                            }
                          >
                            {Array.from({ length: scheduleSegmentCount }, (_, index) => (
                              <label className="block text-sm" key={index}>
                                {scheduleSegmentCount === 2
                                  ? `Chi nhánh ca ${index + 1}`
                                  : 'Chi nhánh'}
                                <Select
                                  className="mt-1"
                                  value={workScheduleBranchIds[index] ?? ''}
                                  onChange={(event) =>
                                    setWorkScheduleBranchIds((current) =>
                                      current.map((id, item) =>
                                        item === index ? event.target.value : id,
                                      ),
                                    )
                                  }
                                >
                                  <option value="">Chọn chi nhánh</option>
                                  {(branches ?? []).map((branch) => (
                                    <option key={branch.id} value={branch.id}>
                                      {branch.name}
                                    </option>
                                  ))}
                                </Select>
                              </label>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      {['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(
                        requestType,
                      ) ? (
                        <label className="block text-sm">
                          Chi nhánh
                          <Select
                            className="mt-1"
                            value={branchLocationId}
                            onChange={(event) => setBranchLocationId(event.target.value)}
                          >
                            <option value="">Chọn địa điểm</option>
                            {(locations ?? []).map((location) => (
                              <option key={location.id} value={location.id}>
                                {location.branchName}
                              </option>
                            ))}
                          </Select>
                        </label>
                      ) : null}
                      {requestType === 'FACE_UNRECOGNIZED' ? (
                        <label className="block text-sm">
                          Nhân viên cần gắn lượt chấm
                          <Select
                            className="mt-1"
                            value={targetEmployeeId}
                            onChange={(event) => setTargetEmployeeId(event.target.value)}
                          >
                            <option value="">Chọn nhân viên</option>
                            {(employees?.items ?? []).map((employee) => (
                              <option key={employee.id} value={employee.id}>
                                {employee.fullName} · {employee.employeeNo}
                              </option>
                            ))}
                          </Select>
                        </label>
                      ) : null}
                      {requestType === 'OVERTIME' ? (
                        isLegacyMinutesOt ? (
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
                          </label>
                        ) : otHasTwoShifts ? (
                          <div className="space-y-3">
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <Label htmlFor="att-self-ot-s1-in">Đầu ca 1 *</Label>
                                <TimeInput
                                  id="att-self-ot-s1-in"
                                  showSeconds={false}
                                  className="mt-1 h-10"
                                  value={otManualStart1}
                                  onChange={setOtManualStart1}
                                />
                              </div>
                              <div>
                                <Label htmlFor="att-self-ot-s1-out">Cuối ca 1 *</Label>
                                <TimeInput
                                  id="att-self-ot-s1-out"
                                  showSeconds={false}
                                  className="mt-1 h-10"
                                  value={otManualEnd1}
                                  onChange={setOtManualEnd1}
                                />
                              </div>
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <Label htmlFor="att-self-ot-s2-in">Đầu ca 2 *</Label>
                                <TimeInput
                                  id="att-self-ot-s2-in"
                                  showSeconds={false}
                                  className="mt-1 h-10"
                                  value={otManualStart2}
                                  onChange={setOtManualStart2}
                                />
                              </div>
                              <div>
                                <Label htmlFor="att-self-ot-s2-out">Cuối ca 2 *</Label>
                                <TimeInput
                                  id="att-self-ot-s2-out"
                                  showSeconds={false}
                                  className="mt-1 h-10"
                                  value={otManualEnd2}
                                  onChange={setOtManualEnd2}
                                />
                              </div>
                            </div>
                            {otManualTimesError ? (
                              <p className="text-xs text-rose-600">{otManualTimesError}</p>
                            ) : null}
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <Label htmlFor="att-self-ot-in">Đầu ca *</Label>
                                <TimeInput
                                  id="att-self-ot-in"
                                  showSeconds={false}
                                  className="mt-1 h-10"
                                  value={otManualStart1}
                                  onChange={setOtManualStart1}
                                />
                              </div>
                              <div>
                                <Label htmlFor="att-self-ot-out">Cuối ca *</Label>
                                <TimeInput
                                  id="att-self-ot-out"
                                  showSeconds={false}
                                  className="mt-1 h-10"
                                  value={otManualEnd1}
                                  onChange={setOtManualEnd1}
                                />
                              </div>
                            </div>
                            {otManualTimesError ? (
                              <p className="text-xs text-rose-600">{otManualTimesError}</p>
                            ) : null}
                          </div>
                        )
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
                          {requiresSelfEditEvidence
                            ? `Ảnh minh chứng * (${remainingEvidenceCount}/5)`
                            : `Ảnh minh chứng (${remainingEvidenceCount}/5)`}
                        </p>
                        <EvidencePhotoAddButton
                          remainingSlots={Math.max(0, 5 - remainingEvidenceCount)}
                          onAddPhotos={(photos) =>
                            setEvidencePhotos((current) => [...current, ...photos].slice(0, 5))
                          }
                          onProcessingChange={setCompressingPhotos}
                        />
                      </div>
                      {(attendanceDetail?.approvalEvidencePhotos?.length ?? 0) > 0 ||
                      evidencePhotos.length > 0 ? (
                        <div>
                          <p className="mb-2 text-sm font-medium">
                            Ảnh chứng minh ({remainingEvidenceCount}/5)
                          </p>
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
                        <Button type="button" variant="secondary" onClick={() => setEditing(false)}>
                          Hủy
                        </Button>
                        <Button
                          type="button"
                          disabled={updateRequest.isPending || attendanceEditInvalid}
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
                  {firstItem?.type === 'OVERTIME' && status !== 'APPROVED' ? (
                    isLegacyMinutesOt ? (
                      <label className="mb-3 block text-sm font-medium text-amber-950">
                        Số phút làm thêm được duyệt
                        <Input
                          className="mt-1 bg-white"
                          type="number"
                          min="0"
                          max="1440"
                          step="1"
                          value={overtimeApprovedMinutes}
                          onChange={(event) => setOvertimeApprovedMinutes(event.target.value)}
                        />
                      </label>
                    ) : (
                      <div className="mb-3 space-y-2">
                        <span className="block text-sm font-medium text-amber-950">
                          Khung giờ ca được duyệt
                        </span>
                        {otHasTwoShifts ? (
                          <div className="space-y-2">
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <span className="text-xs text-amber-900">Đầu ca 1</span>
                                <TimeInput
                                  showSeconds={false}
                                  className="mt-0.5 h-10 bg-white"
                                  value={otManualStart1}
                                  onChange={setOtManualStart1}
                                />
                              </div>
                              <div>
                                <span className="text-xs text-amber-900">Cuối ca 1</span>
                                <TimeInput
                                  showSeconds={false}
                                  className="mt-0.5 h-10 bg-white"
                                  value={otManualEnd1}
                                  onChange={setOtManualEnd1}
                                />
                              </div>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <span className="text-xs text-amber-900">Đầu ca 2</span>
                                <TimeInput
                                  showSeconds={false}
                                  className="mt-0.5 h-10 bg-white"
                                  value={otManualStart2}
                                  onChange={setOtManualStart2}
                                />
                              </div>
                              <div>
                                <span className="text-xs text-amber-900">Cuối ca 2</span>
                                <TimeInput
                                  showSeconds={false}
                                  className="mt-0.5 h-10 bg-white"
                                  value={otManualEnd2}
                                  onChange={setOtManualEnd2}
                                />
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <span className="text-xs text-amber-900">Đầu ca</span>
                              <TimeInput
                                showSeconds={false}
                                className="mt-0.5 h-10 bg-white"
                                value={otManualStart1}
                                onChange={setOtManualStart1}
                              />
                            </div>
                            <div>
                              <span className="text-xs text-amber-900">Cuối ca</span>
                              <TimeInput
                                showSeconds={false}
                                className="mt-0.5 h-10 bg-white"
                                value={otManualEnd1}
                                onChange={setOtManualEnd1}
                              />
                            </div>
                          </div>
                        )}
                        {otManualTimesError ? (
                          <p className="text-xs text-rose-600">{otManualTimesError}</p>
                        ) : null}
                      </div>
                    )
                  ) : null}
                  <label className="block text-sm font-medium text-amber-950">
                    {status === 'APPROVED'
                      ? 'Ghi chú hủy duyệt (không bắt buộc)'
                      : 'Ghi chú hoặc nội dung cần nhân viên bổ sung'}
                    <textarea
                      value={reviewNote}
                      onChange={(event) => setReviewNote(event.target.value)}
                      className="mt-1 min-h-20 w-full rounded-xl border border-amber-200 bg-white px-3 py-2 text-sm font-normal"
                      maxLength={1000}
                    />
                  </label>
                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    {status === 'APPROVED' ? (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={reviewRequest.isPending}
                        onClick={() => decide('CANCEL_APPROVAL')}
                      >
                        <X /> Hủy duyệt
                      </Button>
                    ) : (
                      <>
                        <Button
                          type="button"
                          variant="danger"
                          disabled={reviewRequest.isPending}
                          onClick={() => decide('REJECTED')}
                        >
                          Từ chối
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={reviewRequest.isPending || !reviewNote.trim()}
                          onClick={() => decide('NEEDS_MORE_INFO')}
                        >
                          Cần bổ sung
                        </Button>
                        <Button
                          type="button"
                          disabled={
                            reviewRequest.isPending ||
                            (firstItem?.type === 'OVERTIME' &&
                              (isLegacyMinutesOt
                                ? (overtimeApprovedMinutes === '' && !firstItem.overtimeMinutes) ||
                                  !Number.isInteger(Number(overtimeApprovedMinutes)) ||
                                  Number(overtimeApprovedMinutes) < 0 ||
                                  Number(overtimeApprovedMinutes) > 1440
                                : Boolean(otManualTimesError)))
                          }
                          onClick={() => decide('APPROVED')}
                        >
                          Duyệt
                        </Button>
                      </>
                    )}
                  </div>
                </section>
              ) : null}
            </div>
            <section className="rounded-xl border border-border p-4">
              <h3 className="mb-3 font-medium">Lịch sử thao tác</h3>
              {historyQuery.data?.length ? (
                <ol className="space-y-3">
                  {(
                    historyQuery.data as Array<
                      AttendanceApprovalHistoryEntry & WorkApprovalEditHistoryMeta
                    >
                  ).map((entry) => {
                    const isManagerEdit = Boolean(entry.editedByManager);
                    return (
                      <li
                        key={entry.id}
                        className={
                          isManagerEdit
                            ? 'border-l-2 border-sky-500 pl-3'
                            : 'border-l-2 border-border pl-3'
                        }
                      >
                        <p className="text-sm font-medium">
                          {isManagerEdit
                            ? 'Chỉnh sửa phiếu'
                            : (HISTORY_LABEL[entry.detailAction ?? entry.action] ??
                              entry.detailAction ??
                              entry.action)}
                        </p>
                        <p className="mt-0.5 text-xs text-ink-muted">
                          {entry.actor?.fullName ?? 'Hệ thống'} ·{' '}
                          {formatVnDateTime(entry.createdAt, 'medium')}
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
                        {isManagerEdit && entry.editNote ? (
                          <p className="mt-1 text-xs italic text-ink-muted">
                            Ghi chú: {entry.editNote}
                          </p>
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="text-sm text-ink-muted">Chưa có thao tác.</p>
              )}
            </section>
          </div>
        ) : leaveData ? (
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(18rem,1fr)]">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas/50 p-4">
                <div>
                  <p className="font-semibold">{leaveData.employee.fullName}</p>
                  <p className="text-sm text-ink-muted">
                    {formatLeaveTypeName(leaveData.leaveType.name)} ·{' '}
                    {leaveData.employee.employeeNo}
                  </p>
                </div>
                <StatusBadge status={leaveData.status} />
              </div>
              <section className="rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">{formatLeaveTypeName(leaveData.leaveType.name)}</h3>
                  {canManagerEditLeave && !managerEditing ? (
                    <Button type="button" size="sm" variant="secondary" onClick={openManagerEdit}>
                      <Pencil className="size-3.5" /> Sửa đơn
                    </Button>
                  ) : null}
                </div>
                {managerEditing ? (
                  <div className="mt-3 space-y-3 border-t border-border pt-3">
                    <div>
                      <Label htmlFor="leave-mgr-type">Loại phép</Label>
                      <Select
                        id="leave-mgr-type"
                        className="mt-1"
                        value={leaveTypeId}
                        onChange={(event) => setLeaveTypeId(event.target.value)}
                      >
                        {leaveTypeOptions.map((item) => (
                          <option key={item.id} value={item.id}>
                            {formatLeaveTypeName(item.name)}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="leave-mgr-start">Từ ngày</Label>
                        <Input
                          id="leave-mgr-start"
                          type="date"
                          className="mt-1"
                          value={leaveStartDate}
                          onChange={(event) => setLeaveStartDate(event.target.value)}
                        />
                      </div>
                      <div>
                        <Label htmlFor="leave-mgr-end">Đến ngày</Label>
                        <Input
                          id="leave-mgr-end"
                          type="date"
                          className="mt-1"
                          value={leaveEndDate}
                          onChange={(event) => setLeaveEndDate(event.target.value)}
                        />
                      </div>
                    </div>
                    {managerLeaveDateError ? (
                      <p className="text-xs text-rose-600">{managerLeaveDateError}</p>
                    ) : null}
                    <div>
                      <Label htmlFor="leave-mgr-reason">Nội dung / Lý do</Label>
                      <Textarea
                        id="leave-mgr-reason"
                        value={leaveReason}
                        onChange={(event) => setLeaveReason(event.target.value)}
                        className="mt-1 min-h-20"
                        maxLength={1000}
                      />
                    </div>
                    <div>
                      <Label htmlFor="leave-mgr-edit-note">Ghi chú chỉnh sửa (tùy chọn)</Label>
                      <Input
                        id="leave-mgr-edit-note"
                        className="mt-1"
                        maxLength={300}
                        placeholder="Ví dụ: Điều chỉnh lại ngày nghỉ theo xác nhận của nhân viên"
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
                        disabled={managerLeaveInvalid || updateWorkApproval.isPending}
                        onClick={saveManagerLeave}
                      >
                        {updateWorkApproval.isPending ? 'Đang lưu…' : 'Lưu thay đổi'}
                      </Button>
                    </div>
                  </div>
                ) : editing && canEditLeave ? (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-sm">
                      Từ ngày
                      <Input
                        type="date"
                        value={leaveStartDate}
                        onChange={(event) => setLeaveStartDate(event.target.value)}
                      />
                    </label>
                    <label className="space-y-1 text-sm">
                      Đến ngày
                      <Input
                        type="date"
                        value={leaveEndDate}
                        onChange={(event) => setLeaveEndDate(event.target.value)}
                      />
                    </label>
                  </div>
                ) : (
                  <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <p className="text-xs text-ink-muted">Thời gian xin · Bắt đầu</p>
                      <p>{formatVnDate(leaveData.startDate)}</p>
                    </div>
                    <div>
                      <p className="text-xs text-ink-muted">Kết thúc</p>
                      <p>{formatVnDate(leaveData.endDate)}</p>
                    </div>
                  </div>
                )}
                {!managerEditing ? (
                  <label className="mt-3 block text-sm font-medium">
                    Nội dung
                    {canEditLeave && editing ? (
                      <Textarea
                        value={leaveReason}
                        onChange={(event) => setLeaveReason(event.target.value)}
                        className="mt-1 min-h-24"
                      />
                    ) : (
                      <span className="mt-1 block whitespace-pre-wrap font-normal text-ink-muted">
                        {leaveData.reason}
                      </span>
                    )}
                  </label>
                ) : null}
                {editing && canEditLeave ? (
                  <div className="mt-3 space-y-2">
                    <p className="text-sm font-medium">
                      Ảnh minh chứng ({(leaveData.evidencePhotos?.length ?? 0) + leavePhotos.length}
                      /5)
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
                        <Button type="button" variant="secondary" onClick={() => setEditing(false)}>
                          Hủy
                        </Button>
                        <Button
                          type="button"
                          disabled={
                            compressingPhotos ||
                            updateLeave.isPending ||
                            leaveReason.trim().length < 3 ||
                            !leaveStartDate ||
                            !leaveEndDate
                          }
                          onClick={() => {
                            if (submittingRef.current || updateLeave.isPending) return;
                            submittingRef.current = true;
                            updateLeave.mutate(
                              {
                                startDate: leaveStartDate,
                                endDate: leaveEndDate,
                                reason: leaveReason.trim(),
                                ...(leavePhotos.length
                                  ? {
                                      evidencePhotos: [
                                        ...(leaveData.evidencePhotos ?? []),
                                        ...leavePhotos,
                                      ],
                                    }
                                  : {}),
                              },
                              {
                                onSuccess: () => {
                                  setEditing(false);
                                  setLeavePhotos([]);
                                },
                                onSettled: () => {
                                  submittingRef.current = false;
                                },
                              },
                            );
                          }}
                        >
                          Lưu
                        </Button>
                      </>
                    ) : (
                      <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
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
                  ) : /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(leaveData.documentUrl ?? '') ? (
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
              {employeeId === leaveData.employee.id &&
              ['PENDING', 'NEEDS_MORE_INFO'].includes(leaveData.status) ? (
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={withdrawLeave.isPending}
                    onClick={() => {
                      if (submittingRef.current || withdrawLeave.isPending) return;
                      if (!window.confirm('Bạn có muốn rút đơn này?')) return;
                      submittingRef.current = true;
                      withdrawLeave.mutate(leaveData.id, {
                        onSuccess: () => onOpenChange(false),
                        onError: () => {
                          submittingRef.current = false;
                        },
                      });
                    }}
                  >
                    Rút đơn
                  </Button>
                </div>
              ) : null}
              {canProcessLeave ? (
                <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
                  <label className="block text-sm font-medium text-amber-950">
                    {leaveData.status === 'APPROVED'
                      ? 'Ghi chú hủy duyệt (không bắt buộc)'
                      : 'Ghi chú hoặc nội dung cần nhân viên bổ sung'}
                    <Textarea
                      value={reviewNote}
                      onChange={(event) => setReviewNote(event.target.value)}
                      className="mt-1 min-h-20 border-amber-200 bg-white font-normal"
                      maxLength={1000}
                    />
                  </label>
                  <div className="mt-3 flex justify-end gap-2">
                    {leaveData.status === 'APPROVED' ? (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={decideLeave.isPending}
                        onClick={() => decideLeaveRequest('CANCEL_APPROVAL')}
                      >
                        <X /> Hủy duyệt
                      </Button>
                    ) : (
                      <>
                        <Button
                          type="button"
                          variant="danger"
                          disabled={decideLeave.isPending}
                          onClick={() => decideLeaveRequest('REJECTED')}
                        >
                          Từ chối
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={decideLeave.isPending || !reviewNote.trim()}
                          onClick={() => decideLeaveRequest('NEEDS_MORE_INFO')}
                        >
                          Cần bổ sung
                        </Button>
                        <Button
                          type="button"
                          disabled={decideLeave.isPending}
                          onClick={() => decideLeaveRequest('APPROVED')}
                        >
                          Duyệt
                        </Button>
                      </>
                    )}
                  </div>
                </section>
              ) : null}
            </div>
            <section className="rounded-xl border border-border p-4">
              <h3 className="mb-3 font-medium">Lịch sử thao tác</h3>
              {leaveData.events?.length ? (
                <ol className="space-y-3">
                  {(leaveData.events as Array<LeaveRequestEvent & WorkApprovalEditHistoryMeta>).map(
                    (event) => {
                      const isManagerEdit = Boolean(event.editedByManager);
                      return (
                        <li
                          key={event.id}
                          className={
                            isManagerEdit
                              ? 'border-l-2 border-sky-500 pl-3'
                              : 'border-l-2 border-border pl-3'
                          }
                        >
                          <p className="text-sm font-medium">
                            {isManagerEdit
                              ? 'Chỉnh sửa phiếu'
                              : (LEAVE_ACTION_LABEL[event.action] ?? event.action)}
                          </p>
                          <p className="mt-0.5 text-xs text-ink-muted">
                            {event.actor?.fullName ?? 'Hệ thống'} ·{' '}
                            {formatVnDateTime(event.createdAt, 'medium')}
                          </p>
                          {isManagerEdit && event.changes?.length ? (
                            <ul className="mt-1.5 space-y-0.5 text-xs text-ink-muted">
                              {event.changes.map((change, idx) => (
                                <li key={`${change.field}-${idx}`}>
                                  • {formatHistoryChangeLine(change)}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                          {isManagerEdit ? (
                            event.editNote ? (
                              <p className="mt-1 text-xs italic text-ink-muted">
                                Ghi chú: {event.editNote}
                              </p>
                            ) : null
                          ) : event.comment ? (
                            <p className="mt-1 text-sm text-ink-muted">{event.comment}</p>
                          ) : null}
                        </li>
                      );
                    },
                  )}
                </ol>
              ) : (
                <p className="text-sm text-ink-muted">Chưa có thao tác.</p>
              )}
            </section>
          </div>
        ) : null}
      </DialogContent>
      <Dialog open={confirmDeleteAttendanceOpen} onOpenChange={setConfirmDeleteAttendanceOpen}>
        <DialogContent className="max-w-md p-6">
          <DialogTitle>{canWithdrawAttendance ? 'Rút đơn này?' : 'Xóa phiếu này?'}</DialogTitle>
          <DialogDescription>
            {canWithdrawAttendance
              ? 'Đơn xin duyệt sẽ được rút lại. Lịch sử thao tác vẫn được giữ lại.'
              : 'Phiếu sẽ bị xóa. Lịch sử thao tác vẫn được giữ lại.'}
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
                if (!displayAttendance || submittingRef.current || isRemovingAttendance) return;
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
                  withdrawAttendance.mutate(displayAttendance.id, callbacks);
                } else {
                  deleteAttendance.mutate(displayAttendance.id, callbacks);
                }
              }}
            >
              {isRemovingAttendance
                ? canWithdrawAttendance
                  ? 'Đang rút…'
                  : 'Đang xóa…'
                : canWithdrawAttendance
                  ? 'Rút đơn'
                  : 'Xóa'}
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
                      <div>
                        <p className="text-ink-muted">Giờ vào</p>
                        <p>{formatVnTime(session.checkInAt)}</p>
                      </div>
                      <div>
                        <p className="text-ink-muted">Giờ ra</p>
                        <p>{session.checkOutAt ? formatVnTime(session.checkOutAt) : '--:--'}</p>
                      </div>
                    </div>
                  </section>
                ))}
              </div>
              <dl className="grid grid-cols-2 gap-3 rounded-xl border border-border p-4 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-ink-muted">Trạng thái</dt>
                  <dd>
                    <StatusBadge status={attendanceDetail.status} />
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Tổng giờ</dt>
                  <dd>{(attendanceDetail.totalMinutes ?? 0) / 60} giờ</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Chi nhánh</dt>
                  <dd>{attendanceDetail.attendanceBranchName || '—'}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Ca làm</dt>
                  <dd>
                    {attendanceDetail.manualWorkScheduleName ??
                      attendanceDetail.workScheduleName ??
                      'Chưa có ca'}
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <p className="mt-4 text-sm text-ink-muted">Đang tải chi tiết chấm công…</p>
          )}
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}

export function LeaveRequestDialog({
  open,
  onOpenChange,
  request,
  onUpdated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: LeaveRequest | null;
  onUpdated?: (updated: UpdateWorkApprovalRequestResponse) => void;
}) {
  return (
    <ApprovalRequestDialog
      open={open}
      onOpenChange={onOpenChange}
      value={request ? { kind: 'LEAVE', request } : null}
      onUpdated={onUpdated}
    />
  );
}
