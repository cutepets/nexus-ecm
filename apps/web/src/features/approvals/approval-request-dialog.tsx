'use client';

import Link from 'next/link';
import { ArrowUpRight, ExternalLink, Paperclip, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatWorkApprovalCode,
  type UpdateWorkApprovalRequestInput,
  type UpdateWorkApprovalRequestResponse,
} from '@nexus/shared';
import {
  ApprovalCurrentAttendanceCard,
  ApprovalDecisionSection,
  ApprovalDetailModalShell,
  ApprovalProposalCard,
  type ApprovalHistoryTimelineEntry,
} from '@/features/approvals/approval-detail-modal-shell';
import { EvidencePhotoAddButton, EvidencePhotoGrid } from '@/components/shared/evidence-photo-grid';
import { Badge } from '@/components/ui/badge';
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
  useManualAttendanceSuggestions,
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
  canProposeInOutForType,
  MANUAL_SCHEDULE_OPTION_VALUE,
  resolveCurrentAttendanceDisplay,
  resolveProposedShiftsDisplay,
  type ProposedPunchSlot,
} from '@/features/approvals/correction-request-display';
import {
  canEditApprovalReason,
  canManagerEditWorkApproval,
  extractActualPunchTimes,
  formatActualShiftHint,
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

function ProposedPunchInline({ label, slot }: { label: 'In' | 'Out'; slot: ProposedPunchSlot }) {
  if (slot.source === 'proposed') {
    return (
      <span>
        <span className="text-ink-muted">{label}:</span> {slot.time}
      </span>
    );
  }
  if (slot.source === 'actual_fallback') {
    return (
      <span>
        <span className="text-ink-muted">{label}:</span> {slot.time}{' '}
        <span className="text-xs font-normal text-ink-muted">(đã chấm)</span>
      </span>
    );
  }
  if (slot.source === 'missing') {
    return <span className="text-rose-600">{label}: Chưa điền</span>;
  }
  return <span className="text-ink-muted">{label}: —</span>;
}

const HISTORY_LABEL: Record<string, string> = {
  CREATE: 'Gửi đơn duyệt công',
  UPDATE: 'Cập nhật đơn',
  CANCEL_APPROVAL: 'Duyệt lại',
  NEEDS_MORE_INFO: 'Yêu cầu bổ sung',
  APPROVE: 'Duyệt',
  REJECT: 'Từ chối',
  DELETE: 'Xóa đơn',
  EXPORT: 'Xuất',
};

const LEAVE_ACTION_LABEL: Record<string, string> = {
  CREATED: 'Gửi đơn duyệt công',
  UPDATED: 'Cập nhật đơn',
  APPROVED: 'Duyệt',
  REJECTED: 'Từ chối',
  NEEDS_MORE_INFO: 'Yêu cầu bổ sung',
  APPROVAL_CANCELLED: 'Duyệt lại',
  WITHDRAWN: 'Rút đơn',
  DELETED: 'Xóa đơn',
};

export function ApprovalRequestDialog({
  open,
  onOpenChange,
  value,
  onUpdated,
  code,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: ApprovalRequest | null;
  code?: string;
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
  const canViewDailyTimesheet =
    hasPermission('attendance:update') ||
    canReviewAttendance ||
    (hasPermission('timesheet:read') && canReadAttendance);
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
  const [manualShowShift2, setManualShowShift2] = useState(false);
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
  const allowReason = canEditApprovalReason(currentUser);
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
  const isFinalizedAttendance = status === 'APPROVED' || status === 'REJECTED';
  const isFinalizedLeave = Boolean(
    leaveData && (leaveData.status === 'APPROVED' || leaveData.status === 'REJECTED'),
  );
  const canProcessAttendance = Boolean(
    displayAttendance && canReviewAttendance && (isEditableStatus || isFinalizedAttendance),
  );
  const canProcessLeave = Boolean(
    leaveData && hasPermission('leave:approve') && (isEditableStatus || isFinalizedLeave),
  );
  const canDeleteLeave = Boolean(
    leaveData &&
      hasPermission('leave:approve') &&
      ['PENDING', 'NEEDS_MORE_INFO'].includes(leaveData.status),
  );
  const canWithdrawOwnLeave = Boolean(
    leaveData &&
      employeeId === leaveData.employee.id &&
      ['PENDING', 'NEEDS_MORE_INFO'].includes(leaveData.status),
  );
  const canRemoveLeave = Boolean(canWithdrawOwnLeave || canDeleteLeave);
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
  const [confirmDeleteLeaveOpen, setConfirmDeleteLeaveOpen] = useState(false);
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
  const isRemovingLeave = withdrawLeave.isPending || deleteLeave.isPending;
  const submittingRef = useRef(false);
  const editedScheduleBranchRef = useRef({
    schedule: false,
    branch: false,
    location: false,
  });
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
    Boolean(open && canReadAttendance && displayAttendance?.employee.id && activePunchDate),
  );
  const dayHistoryRow = useMemo(() => {
    if (!displayAttendance?.employee.id) return null;
    const rows = dayAttendanceQuery.data ?? [];
    return (
      rows.find(
        (record) =>
          record.employee.id === displayAttendance.employee.id &&
          !record.isScheduledPlaceholder &&
          !record.id.startsWith('scheduled:'),
      ) ??
      rows.find((record) => record.employee.id === displayAttendance.employee.id) ??
      null
    );
  }, [dayAttendanceQuery.data, displayAttendance?.employee.id]);
  const matchedDayRecord = useMemo(() => {
    if (!displayAttendance) return null;
    if (!isDifferentPunchDate) {
      return attendanceDetail ?? displayAttendance;
    }
    if (
      dayHistoryRow &&
      !dayHistoryRow.isScheduledPlaceholder &&
      !dayHistoryRow.id.startsWith('scheduled:')
    ) {
      return dayHistoryRow;
    }
    return null;
  }, [attendanceDetail, dayHistoryRow, displayAttendance, isDifferentPunchDate]);
  const actualLayer = !isDifferentPunchDate
    ? (attendanceDetail?.actual ?? displayAttendance?.actual ?? dayHistoryRow?.actual ?? null)
    : (matchedDayRecord?.actual ?? dayHistoryRow?.actual ?? null);
  const effectiveLayer = !isDifferentPunchDate
    ? (attendanceDetail?.effective ??
      displayAttendance?.effective ??
      dayHistoryRow?.effective ??
      null)
    : (matchedDayRecord?.effective ?? dayHistoryRow?.effective ?? null);
  const appliedSources = !isDifferentPunchDate
    ? (attendanceDetail?.appliedSources ??
      displayAttendance?.appliedSources ??
      dayHistoryRow?.appliedSources ??
      [])
    : (matchedDayRecord?.appliedSources ?? dayHistoryRow?.appliedSources ?? []);
  const actualTimes = useMemo(
    () => extractActualPunchTimes(actualLayer ?? matchedDayRecord),
    [actualLayer, matchedDayRecord],
  );
  const hasImmediateAttendanceData =
    !isDifferentPunchDate &&
    Boolean(
      actualLayer ||
        attendanceDetailQuery.data ||
        displayAttendance?.sessions !== undefined ||
        displayAttendance?.workScheduleName ||
        displayAttendance?.manualWorkScheduleName ||
        displayAttendance?.attendanceBranchName,
    );
  const isLoadingCurrentAttendance = Boolean(
    canReadAttendance &&
      displayAttendance &&
      !hasImmediateAttendanceData &&
      !dayHistoryRow &&
      (attendanceDetailQuery.isLoading || dayAttendanceQuery.isLoading),
  );
  const currentAttendanceDisplay = useMemo(
    () =>
      resolveCurrentAttendanceDisplay({
        actualRecord: matchedDayRecord,
        dayHistoryRow,
        actualTimes,
        actualLayer,
        effectiveLayer,
        appliedSources,
      }),
    [actualLayer, actualTimes, appliedSources, dayHistoryRow, effectiveLayer, matchedDayRecord],
  );
  const { data: schedules } = useManualAttendanceWorkSchedules(
    Boolean(open && canReadAttendance && displayAttendance),
  );
  const { data: branches } = useAttendanceBranchOptions(
    Boolean(open && canReadAttendance && displayAttendance),
  );
  const { data: attSuggestions } = useManualAttendanceSuggestions(
    displayAttendance?.employee.id ?? '',
    Boolean(
      open &&
        canReadAttendance &&
        (editing || managerEditing) &&
        displayAttendance?.employee.id &&
        activePunchDate,
    ),
    activePunchDate || undefined,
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
  const canEditInOut = canProposeInOutForType(requestType);
  const isManualWrongSchedule =
    requestType === 'WRONG_SCHEDULE' && workScheduleId === MANUAL_SCHEDULE_OPTION_VALUE;
  const selectedSchedule = schedules?.find((schedule) => schedule.id === workScheduleId);
  const scheduleSegmentCount = isManualWrongSchedule
    ? manualShowShift2
      ? 2
      : 1
    : selectedSchedule?.secondStartTime && selectedSchedule.secondEndTime
      ? 2
      : 1;
  const otHasTwoShifts = manualShowShift2;
  const isLegacyMinutesOt = Boolean(
    firstItem?.type === 'OVERTIME' && firstItem?.overtimeMinutes && !firstItem?.manualScheduleTimes,
  );
  const isManualApprovalItem = Boolean(
    (firstItem?.type === 'OVERTIME' && !isLegacyMinutesOt) ||
      (firstItem?.type === 'WRONG_SCHEDULE' &&
        !firstItem?.workScheduleId &&
        firstItem?.manualScheduleTimes?.startTime),
  );
  const otManualTimesError = useMemo(() => {
    const reqFields = otHasTwoShifts
      ? [otManualStart1, otManualEnd1, otManualStart2, otManualEnd2]
      : [otManualStart1, otManualEnd1];
    if (reqFields.some((v) => !isCompleteTime(v))) {
      return otHasTwoShifts
        ? 'Vui lòng điền đủ giờ bắt đầu và kết thúc cho Ca 1 và Ca 2.'
        : 'Vui lòng điền đủ giờ bắt đầu và kết thúc ca (HH:mm).';
    }
    if (timeToMinutes(otManualEnd1) <= timeToMinutes(otManualStart1)) {
      return otHasTwoShifts
        ? 'Giờ kết thúc Ca 1 phải sau giờ bắt đầu Ca 1.'
        : 'Giờ kết thúc ca phải sau giờ bắt đầu ca.';
    }
    if (otHasTwoShifts) {
      if (timeToMinutes(otManualEnd2) <= timeToMinutes(otManualStart2)) {
        return 'Giờ kết thúc Ca 2 phải sau giờ bắt đầu Ca 2.';
      }
      if (timeToMinutes(otManualStart2) < timeToMinutes(otManualEnd1)) {
        return 'Giờ bắt đầu Ca 2 không được trước giờ kết thúc Ca 1.';
      }
    }
    return '';
  }, [otHasTwoShifts, otManualEnd1, otManualEnd2, otManualStart1, otManualStart2]);

  const remainingEvidenceCount =
    (attendanceDetail?.approvalEvidencePhotos?.length ?? 0) -
    removedEvidencePhotoIndexes.length +
    evidencePhotos.length;
  const requiresSelfEditEvidence = true;
  const selfEditOptionalInOutInvalid = useMemo(() => {
    if (!canEditInOut || requestType === 'MISSED_PUNCH') return false;
    const fields = [checkIn, checkOut, ...(attShowShift2 ? [checkIn2, checkOut2] : [])].filter(
      (v) => v.trim().length > 0,
    );
    if (fields.some((v) => !isCompleteTime(v))) return true;
    if (
      isCompleteTime(checkIn) &&
      isCompleteTime(checkOut) &&
      timeToMinutes(checkOut) <= timeToMinutes(checkIn)
    ) {
      return true;
    }
    if (
      attShowShift2 &&
      isCompleteTime(checkIn2) &&
      isCompleteTime(checkOut2) &&
      timeToMinutes(checkOut2) <= timeToMinutes(checkIn2)
    ) {
      return true;
    }
    return false;
  }, [attShowShift2, canEditInOut, checkIn, checkIn2, checkOut, checkOut2, requestType]);

  const attendanceEditInvalid =
    note.trim().length < 5 ||
    remainingEvidenceCount > 5 ||
    (requiresSelfEditEvidence && remainingEvidenceCount < 1) ||
    selfEditOptionalInOutInvalid ||
    (requestType === 'MISSED_PUNCH' &&
      (!isCompleteTime(checkIn) ||
        !isCompleteTime(checkOut) ||
        timeToMinutes(checkOut) <= timeToMinutes(checkIn) ||
        ((attShowShift2 || Boolean(checkIn2.trim()) || Boolean(checkOut2.trim())) &&
          (!isCompleteTime(checkIn2) ||
            !isCompleteTime(checkOut2) ||
            timeToMinutes(checkOut2) <= timeToMinutes(checkIn2))))) ||
    (requestType === 'LATE_ARRIVAL' && !isCompleteTime(checkIn)) ||
    (requestType === 'WRONG_SCHEDULE' &&
      (!workScheduleId ||
        (isManualWrongSchedule && Boolean(otManualTimesError)) ||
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
    if (requestType === 'LATE_ARRIVAL') {
      return checkIn.trim().length > 0 && !isCompleteTime(checkIn)
        ? 'Vui lòng nhập đủ giờ và phút (HH:mm).'
        : '';
    }
    if (!canEditInOut) return '';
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
      return 'Giờ Out ca 1 phải sau giờ In ca 1.';
    }
    if (
      attShowShift2 &&
      isCompleteTime(checkIn2) &&
      isCompleteTime(checkOut2) &&
      timeToMinutes(checkOut2) <= timeToMinutes(checkIn2)
    ) {
      return 'Giờ Out ca 2 phải sau giờ In ca 2.';
    }
    return '';
  }, [
    attShowShift2,
    canEditInOut,
    checkIn,
    checkIn2,
    checkOut,
    checkOut2,
    displayAttendance,
    managerEditing,
    requestType,
  ]);
  const isLocationIncidentType = [
    'GPS_UNAVAILABLE',
    'GPS_PERMISSION_DENIED',
    'OUTSIDE_GEOFENCE',
  ].includes(requestType);
  const managerRequiresScheduleSelection = requestType !== 'OVERTIME' && requestType !== 'OTHER';
  const managerMissingScheduleOrBranch = Boolean(
    managerEditing &&
      ((managerRequiresScheduleSelection && !workScheduleId) ||
        (isLocationIncidentType && (locations?.length ?? 0) > 0
          ? !branchLocationId
          : !workScheduleBranchIds[0])),
  );
  const managerMissingRequiredTimes = Boolean(
    managerEditing &&
      ((requestType === 'MISSED_PUNCH' &&
        (!isCompleteTime(checkIn) ||
          !isCompleteTime(checkOut) ||
          (attShowShift2 && (!isCompleteTime(checkIn2) || !isCompleteTime(checkOut2))))) ||
        (requestType === 'LATE_ARRIVAL' && !isCompleteTime(checkIn))),
  );
  const managerAttendanceInvalid =
    !attWorkDate ||
    note.trim().length < 5 ||
    managerMissingScheduleOrBranch ||
    managerMissingRequiredTimes ||
    Boolean(managerAttendanceTimeError) ||
    (isManualWrongSchedule && Boolean(otManualTimesError)) ||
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
    if (requestType !== 'WRONG_SCHEDULE' && workScheduleId === MANUAL_SCHEDULE_OPTION_VALUE) {
      editedScheduleBranchRef.current.schedule = false;
      setWorkScheduleId('');
    }
  }, [requestType, workScheduleId]);
  useEffect(() => {
    if (requestType !== 'WRONG_SCHEDULE' || !branches?.length) return;
    if (!selectedSchedule && !isManualWrongSchedule) return;
    setWorkScheduleBranchIds((current) =>
      Array.from(
        { length: scheduleSegmentCount },
        (_, index) => current[index] ?? branches[0]?.id ?? '',
      ),
    );
  }, [branches, isManualWrongSchedule, requestType, scheduleSegmentCount, selectedSchedule]);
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
    setManualShowShift2(
      Boolean(
        item?.manualScheduleTimes?.secondStartTime ||
          item?.manualScheduleTimes?.secondEndTime ||
          (!item?.manualScheduleTimes && item?.type === 'OVERTIME' && initialPunches.hasShift2),
      ),
    );
    const hasManualWrongSchedule = Boolean(
      item?.type === 'WRONG_SCHEDULE' &&
        !item?.workScheduleId &&
        item?.manualScheduleTimes?.startTime,
    );
    setWorkScheduleId(
      hasManualWrongSchedule ? MANUAL_SCHEDULE_OPTION_VALUE : (item?.workScheduleId ?? ''),
    );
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
    setConfirmDeleteLeaveOpen(false);
    setAttendanceDetailOpen(false);
    editedScheduleBranchRef.current = {
      schedule: false,
      branch: false,
      location: false,
    };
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

    const currentSchedName =
      matchedDayRecord?.manualWorkScheduleName ??
      matchedDayRecord?.workScheduleName ??
      dayHistoryRow?.manualWorkScheduleName ??
      dayHistoryRow?.workScheduleName ??
      firstItem?.workScheduleName ??
      '';
    const matchedScheduleByCurrent = currentSchedName
      ? schedules?.find((s) => s.name === currentSchedName)?.id
      : undefined;
    const savedScheduleId = isDifferentPunchDate ? '' : (firstItem?.workScheduleId ?? '');
    const suggestedScheduleId =
      savedScheduleId ||
      matchedScheduleByCurrent ||
      attSuggestions?.workScheduleId ||
      schedules?.[0]?.id ||
      '';
    if (!editedScheduleBranchRef.current.schedule && suggestedScheduleId && !workScheduleId) {
      setWorkScheduleId(suggestedScheduleId);
      const matchedSched = schedules?.find((s) => s.id === suggestedScheduleId);
      if (matchedSched?.secondStartTime && matchedSched?.secondEndTime) {
        setAttShowShift2(true);
      }
    }

    const currentBranchRaw =
      matchedDayRecord?.attendanceBranchName ?? dayHistoryRow?.attendanceBranchName ?? '';
    const firstCurrentBranchName = currentBranchRaw.split(',')[0]?.trim() ?? '';
    const matchedBranchByCurrent = firstCurrentBranchName
      ? branches?.find((b) => b.name === firstCurrentBranchName)?.id
      : undefined;
    const savedBranchIds = isDifferentPunchDate ? [] : (firstItem?.workScheduleBranchIds ?? []);
    const suggestedBranch1 =
      savedBranchIds[0] ||
      matchedBranchByCurrent ||
      attSuggestions?.branchId ||
      branches?.[0]?.id ||
      '';
    if (!editedScheduleBranchRef.current.branch && suggestedBranch1 && !workScheduleBranchIds[0]) {
      const suggestedBranch2 =
        savedBranchIds[1] || attSuggestions?.secondBranchId || suggestedBranch1;
      setWorkScheduleBranchIds(
        scheduleSegmentCount === 2 ? [suggestedBranch1, suggestedBranch2] : [suggestedBranch1],
      );
    }

    if (
      !editedScheduleBranchRef.current.location &&
      !branchLocationId &&
      (locations?.length ?? 0) > 0
    ) {
      const savedLocId = isDifferentPunchDate ? '' : (firstItem?.branchLocationId ?? '');
      const byCurrentBranchLoc = firstCurrentBranchName
        ? locations?.find((loc) => loc.branchName === firstCurrentBranchName)?.id
        : undefined;
      const nextLoc =
        savedLocId ||
        byCurrentBranchLoc ||
        attSuggestions?.branchLocationId ||
        locations?.[0]?.id ||
        '';
      if (nextLoc) setBranchLocationId(nextLoc);
    }
  }, [
    attSuggestions,
    branchLocationId,
    branches,
    dayHistoryRow,
    displayAttendance,
    editing,
    firstItem,
    isDifferentPunchDate,
    locations,
    managerEditing,
    matchedDayRecord,
    open,
    scheduleSegmentCount,
    schedules,
    workScheduleBranchIds,
    workScheduleId,
  ]);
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
    editedScheduleBranchRef.current = {
      schedule: false,
      branch: false,
      location: false,
    };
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
      setOtManualStart1(item?.manualScheduleTimes?.startTime ?? currentActual.in1);
      setOtManualEnd1(item?.manualScheduleTimes?.endTime ?? currentActual.out1);
      setOtManualStart2(item?.manualScheduleTimes?.secondStartTime ?? currentActual.in2);
      setOtManualEnd2(item?.manualScheduleTimes?.secondEndTime ?? currentActual.out2);
      setManualShowShift2(
        Boolean(
          item?.manualScheduleTimes?.secondStartTime ||
            item?.manualScheduleTimes?.secondEndTime ||
            (!item?.manualScheduleTimes && item?.type === 'OVERTIME' && currentActual.hasShift2),
        ),
      );
      const hasManualWrongSchedule = Boolean(
        item?.type === 'WRONG_SCHEDULE' &&
          !item?.workScheduleId &&
          item?.manualScheduleTimes?.startTime,
      );
      setWorkScheduleId(
        hasManualWrongSchedule ? MANUAL_SCHEDULE_OPTION_VALUE : (item?.workScheduleId ?? ''),
      );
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
      ...(allowReason ? { reason: note.trim() } : {}),
      editNote: editNote.trim() || null,
    };

    if (isManualWrongSchedule) {
      payload.workScheduleId = null;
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
    } else {
      if (workScheduleId && workScheduleId !== MANUAL_SCHEDULE_OPTION_VALUE) {
        payload.workScheduleId = workScheduleId;
      } else if (prevItem?.workScheduleId) {
        payload.workScheduleId = null;
      }
      if (requestType === 'WRONG_SCHEDULE' && prevItem?.manualScheduleTimes) {
        payload.manualScheduleTimes = null;
      }
    }

    if (isLocationIncident && (locations?.length ?? 0) > 0) {
      if (branchLocationId) {
        payload.branchLocationId = branchLocationId;
      } else if (prevItem?.branchLocationId) {
        payload.branchLocationId = null;
      }
    } else if (cleanedBranchIds.length > 0) {
      payload.workScheduleBranchIds = cleanedBranchIds.slice(0, scheduleSegmentCount);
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
      canEditInOut &&
      (anyTimeEdited ||
        prevHadProposedTimes ||
        requestType === 'MISSED_PUNCH' ||
        (attShowShift2 &&
          (isCompleteTime(checkIn2) || isCompleteTime(checkOut2)) &&
          !actualTimes.hasShift2));

    if (requestType === 'LATE_ARRIVAL') {
      if (editedTimeFieldsRef.current.in1 || prevItem?.proposedCheckIn || isCompleteTime(checkIn)) {
        payload.proposedCheckIn = isCompleteTime(checkIn)
          ? (requestedDateTime(attWorkDate, checkIn) ?? null)
          : null;
      }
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
    } else if (requestType === 'OVERTIME' && nextOt !== null) {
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
      ...(allowReason ? { reason: leaveReason.trim() } : {}),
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
    const allowSelfInOut = canProposeInOutForType(type);
    const isSelfManualSchedule =
      type === 'WRONG_SCHEDULE' && workScheduleId === MANUAL_SCHEDULE_OPTION_VALUE;
    if (type === 'MISSED_PUNCH' && !checkIn && !checkOut && !checkIn2 && !checkOut2) return;
    if (type === 'LATE_ARRIVAL' && !isCompleteTime(checkIn)) return;
    if (
      type === 'WRONG_SCHEDULE' &&
      (!workScheduleId ||
        (isSelfManualSchedule && Boolean(otManualTimesError)) ||
        workScheduleBranchIds.slice(0, scheduleSegmentCount).some((id) => !id))
    )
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
          (allowSelfInOut || type === 'LATE_ARRIVAL') && isCompleteTime(checkIn)
            ? requestedDateTime(workDate, checkIn)
            : undefined,
        proposedCheckOut:
          allowSelfInOut && isCompleteTime(checkOut)
            ? requestedDateTime(workDate, checkOut)
            : undefined,
        proposedCheckIn2:
          allowSelfInOut && attShowShift2 && isCompleteTime(checkIn2)
            ? requestedDateTime(workDate, checkIn2)
            : undefined,
        proposedCheckOut2:
          allowSelfInOut && attShowShift2 && isCompleteTime(checkOut2)
            ? requestedDateTime(workDate, checkOut2)
            : undefined,
        overtimeMinutes:
          type === 'OVERTIME' && isLegacyMinutesOt ? Number(overtimeMinutes) : undefined,
        manualScheduleTimes:
          (type === 'OVERTIME' && !isLegacyMinutesOt) || isSelfManualSchedule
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
        workScheduleId:
          type === 'WRONG_SCHEDULE' && !isSelfManualSchedule ? workScheduleId : undefined,
        workScheduleBranchIds:
          type === 'WRONG_SCHEDULE'
            ? workScheduleBranchIds.slice(0, scheduleSegmentCount)
            : undefined,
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
        canProposeInOutForType(firstItem?.type) &&
        (firstItem?.type === 'MISSED_PUNCH' ||
          firstItem?.proposedCheckIn ||
          firstItem?.proposedCheckOut ||
          firstItem?.proposedCheckIn2 ||
          firstItem?.proposedCheckOut2)
          ? {
              proposedCheckIn: firstItem?.proposedCheckIn,
              proposedCheckOut: firstItem?.proposedCheckOut,
              proposedCheckIn2: firstItem?.proposedCheckIn2,
              proposedCheckOut2: firstItem?.proposedCheckOut2,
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
              ...(firstItem.workScheduleId ? { workScheduleId: firstItem.workScheduleId } : {}),
              workScheduleBranchIds: firstItem.workScheduleBranchIds,
              ...(!firstItem.workScheduleId && firstItem.manualScheduleTimes
                ? {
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
        onSuccess: (updatedRecord) => {
          if (decision === 'CANCEL_APPROVAL') {
            setLiveAttendance({
              record: {
                ...displayAttendance,
                ...updatedRecord,
                approvalStatus: 'PENDING',
                approvalDisplayStatus: 'PENDING',
                approvalItems: (displayAttendance.approvalItems ?? []).map((item) => ({
                  ...item,
                  decision: 'PENDING',
                })),
              },
              previousId: displayAttendance.id,
              updatedAt: Date.now(),
            });
            setReviewNote('');
            void attendanceDetailQuery.refetch();
            void dayAttendanceQuery.refetch();
            void historyQuery.refetch();
            return;
          }
          onOpenChange(false);
        },
        onSettled: () => {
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
        onSuccess: (updatedLeave) => {
          if (decision === 'CANCEL_APPROVAL') {
            setLiveLeave({
              record: updatedLeave
                ? { ...leaveData, ...updatedLeave, status: 'PENDING' }
                : { ...leaveData, status: 'PENDING' },
              updatedAt: Date.now(),
            });
            setReviewNote('');
            void leaveDetailQuery.refetch();
            return;
          }
          onOpenChange(false);
        },
        onSettled: () => {
          submittingRef.current = false;
        },
      },
    );
  };
  const attendanceTypeBadgeLabel = displayAttendance
    ? (ATTENDANCE_REASON[
        displayAttendance.approvalItems?.[0]?.type ?? displayAttendance.exceptionType ?? ''
      ] ?? 'Chấm công')
    : '';
  const headerBadgeLabel = displayAttendance
    ? attendanceTypeBadgeLabel
    : leaveData
      ? formatLeaveTypeName(leaveData.leaveType.name) || 'Nghỉ phép'
      : '';
  const historyEntries: ApprovalHistoryTimelineEntry[] = displayAttendance
    ? (
        (historyQuery.data ?? []) as Array<
          AttendanceApprovalHistoryEntry & WorkApprovalEditHistoryMeta
        >
      ).map((entry) => {
        const isManagerEdit = Boolean(entry.editedByManager);
        return {
          id: entry.id,
          title: isManagerEdit
            ? 'Chỉnh sửa phiếu'
            : (HISTORY_LABEL[entry.detailAction ?? entry.action] ??
              entry.detailAction ??
              entry.action),
          actorName: entry.actor?.fullName ?? 'Hệ thống',
          createdAt: entry.createdAt,
          note: isManagerEdit ? null : entry.editNote,
          isManagerEdit,
          editNote: entry.editNote,
          changes: entry.changes,
        };
      })
    : leaveData
      ? (leaveData.events as Array<LeaveRequestEvent & WorkApprovalEditHistoryMeta>).map(
          (event) => {
            const isManagerEdit = Boolean(event.editedByManager);
            return {
              id: event.id,
              title: isManagerEdit
                ? 'Chỉnh sửa phiếu'
                : (LEAVE_ACTION_LABEL[event.action] ?? event.action),
              actorName: event.actor?.fullName ?? 'Hệ thống',
              createdAt: event.createdAt,
              note: event.comment,
              isManagerEdit,
              editNote: event.editNote,
              changes: event.changes,
            };
          },
        )
      : [];

  const proposedAttendanceScheduleSummary = useMemo(() => {
    if (!displayAttendance) return '—';
    const item = firstItem;
    if (item?.manualScheduleTimes?.startTime && item?.manualScheduleTimes?.endTime) {
      const m = item.manualScheduleTimes;
      return `Ca thủ công (${m.startTime}–${m.endTime}${
        m.secondStartTime && m.secondEndTime ? ` · ${m.secondStartTime}–${m.secondEndTime}` : ''
      })`;
    }
    if (item?.workScheduleId) {
      const matched = schedules?.find((s) => s.id === item.workScheduleId);
      if (matched) {
        return `${matched.name} (${matched.startTime}–${matched.endTime}${
          matched.secondStartTime && matched.secondEndTime
            ? ` · ${matched.secondStartTime}–${matched.secondEndTime}`
            : ''
        })`;
      }
    }
    if (item?.workScheduleName) return item.workScheduleName;
    return currentAttendanceDisplay.scheduleSummary !== 'Chưa xếp ca'
      ? currentAttendanceDisplay.scheduleSummary
      : '—';
  }, [currentAttendanceDisplay.scheduleSummary, displayAttendance, firstItem, schedules]);

  const proposedAttendanceBranchSummary = useMemo(() => {
    if (!displayAttendance) return { primary: '—', secondary: null as string | null };
    const item = firstItem;
    const branchIds = (item?.workScheduleBranchIds ?? []).filter(Boolean);
    if (branchIds.length > 0 && branches?.length) {
      const b1 = branches.find((b) => b.id === branchIds[0])?.name;
      const b2 =
        branchIds[1] && branchIds[1] !== branchIds[0]
          ? (branches.find((b) => b.id === branchIds[1])?.name ?? null)
          : null;
      if (b1) return { primary: b1, secondary: b2 };
    }
    return {
      primary: displayAttendance.attendanceBranchName || '—',
      secondary: null,
    };
  }, [branches, displayAttendance, firstItem]);

  const attendanceProposedShiftsDisplay = useMemo(() => {
    const itemType = firstItem?.type ?? displayAttendance?.exceptionType ?? '';
    const in1 = requestedTime(firstItem?.proposedCheckIn);
    const out1 = requestedTime(firstItem?.proposedCheckOut);
    const in2 = requestedTime(firstItem?.proposedCheckIn2);
    const out2 = requestedTime(firstItem?.proposedCheckOut2);
    if (!canProposeInOutForType(itemType)) return null;
    if (itemType !== 'MISSED_PUNCH' && !in1 && !out1 && !in2 && !out2) return null;
    return resolveProposedShiftsDisplay({
      requestType: 'MISSED_PUNCH',
      status,
      proposed: { in1, out1, in2, out2 },
      actual: actualTimes,
    });
  }, [actualTimes, displayAttendance?.exceptionType, firstItem, status]);

  const latestAttendanceDecisionEntry = useMemo(
    () =>
      [...historyEntries]
        .reverse()
        .find((entry) =>
          ['Duyệt', 'Từ chối', 'Yêu cầu bổ sung', 'Duyệt lại'].includes(entry.title),
        ) ?? null,
    [historyEntries],
  );

  const latestLeaveReviewEvent = useMemo(() => {
    if (!leaveData?.events?.length) return null;
    return (
      [...leaveData.events]
        .reverse()
        .find(
          (event) =>
            ['APPROVED', 'REJECTED', 'NEEDS_MORE_INFO', 'APPROVAL_CANCELLED'].includes(
              event.action,
            ) && Boolean(event.comment?.trim()),
        ) ?? null
    );
  }, [leaveData?.events]);

  const leaveTotalDays = useMemo(() => {
    if (!leaveData) return 1;
    const start = new Date(leaveData.startDate);
    const end = new Date(leaveData.endDate);
    const diff =
      (Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()) -
        Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate())) /
      86_400_000;
    return Math.max(1, Math.floor(diff) + 1);
  }, [leaveData]);

  const employeeName = displayAttendance
    ? displayAttendance.employee.fullName
    : (leaveData?.employee.fullName ?? 'Nhân viên');
  const employeeSubtitle = displayAttendance
    ? `Ngày ${formatVnDate(displayAttendance.workDate)}${
        displayAttendance.employee.employeeNo ? ` · ${displayAttendance.employee.employeeNo}` : ''
      }`
    : leaveData
      ? `${
          formatVnDate(leaveData.startDate) === formatVnDate(leaveData.endDate)
            ? `Ngày ${formatVnDate(leaveData.startDate)}`
            : `${formatVnDate(leaveData.startDate)} – ${formatVnDate(leaveData.endDate)}`
        }${leaveData.employee.employeeNo ? ` · ${leaveData.employee.employeeNo}` : ''}`
      : '';

  const confirmWithdrawProps = displayAttendance
    ? {
        open: confirmDeleteAttendanceOpen,
        onOpenChange: setConfirmDeleteAttendanceOpen,
        title: canWithdrawAttendance ? 'Rút đơn duyệt công' : 'Xóa đơn duyệt công',
        description: canWithdrawAttendance
          ? 'Đơn xin duyệt sẽ được rút lại. Lịch sử thao tác vẫn được giữ lại.'
          : 'Đơn sẽ bị xóa. Lịch sử thao tác vẫn được giữ lại.',
        confirmLabel: canWithdrawAttendance ? 'Rút đơn' : 'Xóa đơn',
        pendingLabel: canWithdrawAttendance ? 'Đang rút…' : 'Đang xóa…',
        isPending: isRemovingAttendance,
        onConfirm: () => {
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
        },
      }
    : leaveData
      ? {
          open: confirmDeleteLeaveOpen,
          onOpenChange: setConfirmDeleteLeaveOpen,
          title: canWithdrawOwnLeave ? 'Rút đơn duyệt công' : 'Xóa đơn duyệt công',
          description: canWithdrawOwnLeave
            ? 'Bạn có chắc muốn rút đơn nghỉ phép này? Lịch sử thao tác vẫn được giữ lại.'
            : 'Đơn nghỉ phép sẽ bị xóa. Lịch sử thao tác vẫn được giữ lại.',
          confirmLabel: canWithdrawOwnLeave ? 'Rút đơn' : 'Xóa đơn',
          pendingLabel: canWithdrawOwnLeave ? 'Đang rút…' : 'Đang xóa…',
          isPending: isRemovingLeave,
          onConfirm: () => {
            if (!leaveData || submittingRef.current || isRemovingLeave) return;
            submittingRef.current = true;
            const callbacks = {
              onSuccess: () => {
                setConfirmDeleteLeaveOpen(false);
                onOpenChange(false);
              },
              onSettled: () => {
                submittingRef.current = false;
              },
            };
            if (canWithdrawOwnLeave) {
              withdrawLeave.mutate(leaveData.id, callbacks);
            } else {
              deleteLeave.mutate(leaveData.id, callbacks);
            }
          },
        }
      : undefined;

  const approvalCode =
    code ??
    (leaveData
      ? formatWorkApprovalCode('LEAVE', leaveData.id)
      : displayAttendance && !displayAttendance.id.startsWith('scheduled:')
        ? formatWorkApprovalCode('ATTENDANCE', displayAttendance.id)
        : undefined);

  return (
    <>
      <ApprovalDetailModalShell
        open={open}
        onOpenChange={onOpenChange}
        title="Chi tiết đơn duyệt công"
        typeBadgeLabel={headerBadgeLabel}
        code={approvalCode}
        srDescription="Xem chi tiết, chỉnh sửa, rút đơn hoặc phê duyệt đơn duyệt công."
        employeeName={employeeName}
        employeeSubtitle={employeeSubtitle}
        status={status}
        headerAction={
          displayAttendance ? (
            canViewDailyTimesheet && !displayAttendance.id.startsWith('scheduled:') ? (
              <Button asChild type="button" size="sm" variant="secondary">
                <Link
                  href={`/dashboard/bang-cong?view=daily&attendanceId=${encodeURIComponent(displayAttendance.id)}`}
                  onClick={() => onOpenChange(false)}
                >
                  Xem chấm công
                  <ArrowUpRight className="size-3.5" aria-hidden="true" />
                </Link>
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setAttendanceDetailOpen(true)}
              >
                Xem chấm công
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </Button>
            )
          ) : null
        }
        historyEntries={historyEntries}
        confirmWithdraw={confirmWithdrawProps}
      >
        {displayAttendance ? (
          <>
            <ApprovalCurrentAttendanceCard
              canReadAttendance={canReadAttendance}
              isLoading={isLoadingCurrentAttendance}
              display={currentAttendanceDisplay}
            />

            <ApprovalProposalCard
              typeBadgeLabel={attendanceTypeBadgeLabel}
              canEdit={
                (canManagerEditAttendance && !managerEditing) || (canEditAttendance && !editing)
              }
              onEdit={
                canManagerEditAttendance && !managerEditing
                  ? openManagerEdit
                  : canEditAttendance && !editing
                    ? () => {
                        editedScheduleBranchRef.current = {
                          schedule: false,
                          branch: false,
                          location: false,
                        };
                        editedTimeFieldsRef.current = {
                          in1: false,
                          out1: false,
                          in2: false,
                          out2: false,
                        };
                        const currentActual = extractActualPunchTimes(
                          attendanceDetail ?? displayAttendance,
                        );
                        const nextIn2 =
                          requestedTime(firstItem?.proposedCheckIn2) || currentActual.in2;
                        const nextOut2 =
                          requestedTime(firstItem?.proposedCheckOut2) || currentActual.out2;
                        setCheckIn(requestedTime(firstItem?.proposedCheckIn) || currentActual.in1);
                        setCheckOut(
                          requestedTime(firstItem?.proposedCheckOut) || currentActual.out1,
                        );
                        setCheckIn2(nextIn2);
                        setCheckOut2(nextOut2);
                        setAttShowShift2(Boolean(nextIn2 || nextOut2));
                        setOtManualStart1(
                          firstItem?.manualScheduleTimes?.startTime ?? currentActual.in1,
                        );
                        setOtManualEnd1(
                          firstItem?.manualScheduleTimes?.endTime ?? currentActual.out1,
                        );
                        setOtManualStart2(
                          firstItem?.manualScheduleTimes?.secondStartTime ?? currentActual.in2,
                        );
                        setOtManualEnd2(
                          firstItem?.manualScheduleTimes?.secondEndTime ?? currentActual.out2,
                        );
                        setManualShowShift2(
                          Boolean(
                            firstItem?.manualScheduleTimes?.secondStartTime ||
                              firstItem?.manualScheduleTimes?.secondEndTime ||
                              (!firstItem?.manualScheduleTimes &&
                                firstItem?.type === 'OVERTIME' &&
                                currentActual.hasShift2),
                          ),
                        );
                        const hasManualWrongSchedule = Boolean(
                          firstItem?.type === 'WRONG_SCHEDULE' &&
                            !firstItem?.workScheduleId &&
                            firstItem?.manualScheduleTimes?.startTime,
                        );
                        setWorkScheduleId(
                          hasManualWrongSchedule
                            ? MANUAL_SCHEDULE_OPTION_VALUE
                            : (firstItem?.workScheduleId ?? ''),
                        );
                        setEditing(true);
                      }
                    : undefined
              }
            >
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
                      <Label htmlFor="att-mgr-date">Ngày áp dụng *</Label>
                      <Input
                        id="att-mgr-date"
                        type="date"
                        className="mt-1 bg-white"
                        value={attWorkDate}
                        onChange={(event) => {
                          editedScheduleBranchRef.current = {
                            schedule: false,
                            branch: false,
                            location: false,
                          };
                          editedTimeFieldsRef.current = {
                            in1: false,
                            out1: false,
                            in2: false,
                            out2: false,
                          };
                          setWorkScheduleId('');
                          setWorkScheduleBranchIds([]);
                          setBranchLocationId('');
                          setAttWorkDate(event.target.value);
                        }}
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="att-mgr-schedule">
                        {managerRequiresScheduleSelection ? 'Ca làm *' : 'Ca làm'}
                      </Label>
                      <Select
                        id="att-mgr-schedule"
                        className="mt-1 bg-white"
                        value={workScheduleId}
                        onChange={(event) => {
                          editedScheduleBranchRef.current.schedule = true;
                          const nextId = event.target.value;
                          setWorkScheduleId(nextId);
                          const matched = schedules?.find((s) => s.id === nextId);
                          if (matched?.secondStartTime && matched?.secondEndTime) {
                            setAttShowShift2(true);
                          }
                        }}
                      >
                        <option value="">— Chọn ca làm —</option>
                        {requestType === 'WRONG_SCHEDULE' ? (
                          <option value={MANUAL_SCHEDULE_OPTION_VALUE}>
                            Ca thủ công (ca đặc biệt)
                          </option>
                        ) : null}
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
                        {scheduleSegmentCount === 2 ? 'Chi nhánh ca 1 *' : 'Chi nhánh *'}
                      </Label>
                      {['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(
                        requestType,
                      ) && (locations?.length ?? 0) > 0 ? (
                        <Select
                          id="att-mgr-branch1"
                          className="mt-1 bg-white"
                          value={branchLocationId}
                          onChange={(event) => {
                            editedScheduleBranchRef.current.location = true;
                            setBranchLocationId(event.target.value);
                          }}
                        >
                          <option value="">— Chọn địa điểm —</option>
                          {(locations ?? []).map((location) => (
                            <option key={location.id} value={location.id}>
                              {location.branchName}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Select
                          id="att-mgr-branch1"
                          className="mt-1 bg-white"
                          value={workScheduleBranchIds[0] ?? ''}
                          onChange={(event) => {
                            editedScheduleBranchRef.current.branch = true;
                            const nextBranch = event.target.value;
                            setWorkScheduleBranchIds((current) => [
                              nextBranch,
                              ...current.slice(1),
                            ]);
                          }}
                        >
                          <option value="">— Chọn chi nhánh —</option>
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
                        <Label htmlFor="att-mgr-late-in">Giờ dự kiến đến *</Label>
                        {actualTimes.in1 ? (
                          <span className="text-xs tabular-nums text-ink-muted">
                            Chấm thật: In {actualTimes.in1}
                          </span>
                        ) : null}
                      </div>
                      <TimeInput
                        id="att-mgr-late-in"
                        className="mt-1 bg-white"
                        aria-label="Giờ dự kiến đến"
                        showSeconds={false}
                        value={checkIn}
                        onChange={(val) => {
                          editedTimeFieldsRef.current.in1 = true;
                          setCheckIn(val);
                        }}
                      />
                    </div>
                  ) : canEditInOut ? (
                    <div className="space-y-2.5">
                      <div className="rounded-xl border border-border bg-white/80 p-3">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-medium text-ink-muted">Giờ In / Out Ca 1</p>
                          {formatActualShiftHint(actualTimes.in1, actualTimes.out1) ? (
                            <span className="text-xs tabular-nums text-ink-muted">
                              {formatActualShiftHint(actualTimes.in1, actualTimes.out1)}
                            </span>
                          ) : null}
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="text-sm">
                            <Label htmlFor="att-mgr-in1">In 1</Label>
                            <TimeInput
                              id="att-mgr-in1"
                              className="mt-1 bg-white"
                              aria-label="In 1"
                              showSeconds={false}
                              value={checkIn}
                              onChange={(val) => {
                                editedTimeFieldsRef.current.in1 = true;
                                setCheckIn(val);
                              }}
                            />
                          </div>
                          <div className="text-sm">
                            <Label htmlFor="att-mgr-out1">Out 1</Label>
                            <TimeInput
                              id="att-mgr-out1"
                              className="mt-1 bg-white"
                              aria-label="Out 1"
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
                        <div className="rounded-xl border border-dashed border-border bg-white/70 p-3">
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-xs font-medium text-ink-muted">
                                Giờ In / Out Ca 2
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
                              <Label htmlFor="att-mgr-in2">In 2</Label>
                              <TimeInput
                                id="att-mgr-in2"
                                className="mt-1 bg-white"
                                aria-label="In 2"
                                showSeconds={false}
                                value={checkIn2}
                                onChange={(val) => {
                                  editedTimeFieldsRef.current.in2 = true;
                                  setCheckIn2(val);
                                }}
                              />
                            </div>
                            <div className="text-sm">
                              <Label htmlFor="att-mgr-out2">Out 2</Label>
                              <TimeInput
                                id="att-mgr-out2"
                                className="mt-1 bg-white"
                                aria-label="Out 2"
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
                  ) : null}

                  {requestType === 'OVERTIME' && isLegacyMinutesOt ? (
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
                  ) : (requestType === 'OVERTIME' && !isLegacyMinutesOt) ||
                    isManualWrongSchedule ? (
                    <div className="space-y-2.5 rounded-xl border border-border bg-white/80 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-medium text-ink-muted">Khung giờ ca thủ công</p>
                        {!otHasTwoShifts ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            className="h-7 text-xs"
                            onClick={() => setManualShowShift2(true)}
                          >
                            <Plus className="size-3.5" /> Thêm ca 2
                          </Button>
                        ) : null}
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <Label htmlFor="att-mgr-ot-s1-in">
                            {otHasTwoShifts ? 'Bắt đầu ca 1 *' : 'Bắt đầu ca *'}
                          </Label>
                          <TimeInput
                            id="att-mgr-ot-s1-in"
                            showSeconds={false}
                            className="mt-1 h-10 bg-white"
                            value={otManualStart1}
                            onChange={setOtManualStart1}
                          />
                        </div>
                        <div>
                          <Label htmlFor="att-mgr-ot-s1-out">
                            {otHasTwoShifts ? 'Kết thúc ca 1 *' : 'Kết thúc ca *'}
                          </Label>
                          <TimeInput
                            id="att-mgr-ot-s1-out"
                            showSeconds={false}
                            className="mt-1 h-10 bg-white"
                            value={otManualEnd1}
                            onChange={setOtManualEnd1}
                          />
                        </div>
                      </div>
                      {otHasTwoShifts ? (
                        <div className="space-y-2 rounded-lg border border-dashed border-border bg-white/70 p-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-ink-muted">Ca 2</span>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 text-xs text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                              onClick={() => {
                                setManualShowShift2(false);
                                setOtManualStart2('');
                                setOtManualEnd2('');
                              }}
                            >
                              <Trash2 className="size-3.5" /> Xóa ca 2
                            </Button>
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <Label htmlFor="att-mgr-ot-s2-in">Bắt đầu ca 2 *</Label>
                              <TimeInput
                                id="att-mgr-ot-s2-in"
                                showSeconds={false}
                                className="mt-1 h-10 bg-white"
                                value={otManualStart2}
                                onChange={setOtManualStart2}
                              />
                            </div>
                            <div>
                              <Label htmlFor="att-mgr-ot-s2-out">Kết thúc ca 2 *</Label>
                              <TimeInput
                                id="att-mgr-ot-s2-out"
                                showSeconds={false}
                                className="mt-1 h-10 bg-white"
                                value={otManualEnd2}
                                onChange={setOtManualEnd2}
                              />
                            </div>
                          </div>
                        </div>
                      ) : null}
                      {otManualTimesError ? (
                        <p className="text-xs text-rose-600">{otManualTimesError}</p>
                      ) : null}
                    </div>
                  ) : null}

                  {managerAttendanceTimeError ? (
                    <p className="text-xs text-rose-600">{managerAttendanceTimeError}</p>
                  ) : managerMissingScheduleOrBranch ? (
                    <p className="text-xs text-rose-600">
                      Vui lòng chọn đầy đủ Ca làm và Chi nhánh trước khi lưu.
                    </p>
                  ) : managerMissingRequiredTimes ? (
                    <p className="text-xs text-rose-600">
                      Vui lòng nhập đủ giờ In / Out còn thiếu (HH:mm).
                    </p>
                  ) : null}

                  <div>
                    <Label htmlFor="att-mgr-note">Nội dung / Lý do</Label>
                    <Textarea
                      id="att-mgr-note"
                      disabled={!allowReason}
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      className="mt-1 min-h-20"
                      maxLength={1000}
                    />
                  </div>

                  <div>
                    <Label htmlFor="att-mgr-edit-note">Ghi chú chỉnh sửa (Tùy chọn)</Label>
                    <Input
                      id="att-mgr-edit-note"
                      className="mt-1"
                      maxLength={300}
                      placeholder="Nhập ghi chú chỉnh sửa"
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
              ) : editing && canEditAttendance ? (
                <div className="space-y-3 border-t border-sky-200/80 pt-3">
                  <label className="block text-sm font-medium">
                    Loại xin duyệt
                    <Select
                      className="mt-1 bg-white"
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
                  {canEditInOut ? (
                    <div className="space-y-2.5">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="text-sm">
                          <span className="block">
                            {requestType === 'MISSED_PUNCH' ? 'In 1 *' : 'In 1'}
                          </span>
                          <TimeInput
                            className="mt-1 bg-white"
                            aria-label="In 1"
                            showSeconds={false}
                            value={checkIn}
                            onChange={(val) => {
                              editedTimeFieldsRef.current.in1 = true;
                              setCheckIn(val);
                            }}
                          />
                        </div>
                        <div className="text-sm">
                          <span className="block">
                            {requestType === 'MISSED_PUNCH' ? 'Out 1 *' : 'Out 1'}
                          </span>
                          <TimeInput
                            className="mt-1 bg-white"
                            aria-label="Out 1"
                            showSeconds={false}
                            value={checkOut}
                            onChange={(val) => {
                              editedTimeFieldsRef.current.out1 = true;
                              setCheckOut(val);
                            }}
                          />
                        </div>
                      </div>
                      {attShowShift2 ? (
                        <div className="space-y-2 rounded-xl border border-dashed border-border bg-white/70 p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-ink-muted">Ca 2</span>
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
                              <span className="block">In 2</span>
                              <TimeInput
                                className="mt-1 bg-white"
                                aria-label="In 2"
                                showSeconds={false}
                                value={checkIn2}
                                onChange={(val) => {
                                  editedTimeFieldsRef.current.in2 = true;
                                  setCheckIn2(val);
                                }}
                              />
                            </div>
                            <div className="text-sm">
                              <span className="block">Out 2</span>
                              <TimeInput
                                className="mt-1 bg-white"
                                aria-label="Out 2"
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
                  ) : null}
                  {requestType === 'LATE_ARRIVAL' ? (
                    <div className="text-sm">
                      <span className="block">Giờ dự kiến đến *</span>
                      <TimeInput
                        className="mt-1 bg-white"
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
                          className="mt-1 bg-white"
                          value={workScheduleId}
                          onChange={(event) => {
                            editedScheduleBranchRef.current.schedule = true;
                            setWorkScheduleId(event.target.value);
                          }}
                        >
                          <option value="">Chọn ca</option>
                          <option value={MANUAL_SCHEDULE_OPTION_VALUE}>
                            Ca thủ công (ca đặc biệt)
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
                      </label>
                      {isManualWrongSchedule ? (
                        <div className="space-y-2.5 rounded-xl border border-border bg-white/80 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-medium text-ink-muted">
                              Khung giờ ca thủ công
                            </span>
                            {!otHasTwoShifts ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                className="h-7 text-xs"
                                onClick={() => setManualShowShift2(true)}
                              >
                                <Plus className="size-3.5" /> Thêm ca 2
                              </Button>
                            ) : null}
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <Label htmlFor="att-self-ws-s1-in">
                                {otHasTwoShifts ? 'Bắt đầu ca 1 *' : 'Bắt đầu ca *'}
                              </Label>
                              <TimeInput
                                id="att-self-ws-s1-in"
                                showSeconds={false}
                                className="mt-1 h-10 bg-white"
                                value={otManualStart1}
                                onChange={setOtManualStart1}
                              />
                            </div>
                            <div>
                              <Label htmlFor="att-self-ws-s1-out">
                                {otHasTwoShifts ? 'Kết thúc ca 1 *' : 'Kết thúc ca *'}
                              </Label>
                              <TimeInput
                                id="att-self-ws-s1-out"
                                showSeconds={false}
                                className="mt-1 h-10 bg-white"
                                value={otManualEnd1}
                                onChange={setOtManualEnd1}
                              />
                            </div>
                          </div>
                          {otHasTwoShifts ? (
                            <div className="space-y-2 rounded-lg border border-dashed border-border bg-white/70 p-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-medium text-ink-muted">Ca 2</span>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 text-xs text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                  onClick={() => {
                                    setManualShowShift2(false);
                                    setOtManualStart2('');
                                    setOtManualEnd2('');
                                  }}
                                >
                                  <Trash2 className="size-3.5" /> Xóa ca 2
                                </Button>
                              </div>
                              <div className="grid grid-cols-2 gap-3">
                                <div>
                                  <Label htmlFor="att-self-ws-s2-in">Bắt đầu ca 2 *</Label>
                                  <TimeInput
                                    id="att-self-ws-s2-in"
                                    showSeconds={false}
                                    className="mt-1 h-10 bg-white"
                                    value={otManualStart2}
                                    onChange={setOtManualStart2}
                                  />
                                </div>
                                <div>
                                  <Label htmlFor="att-self-ws-s2-out">Kết thúc ca 2 *</Label>
                                  <TimeInput
                                    id="att-self-ws-s2-out"
                                    showSeconds={false}
                                    className="mt-1 h-10 bg-white"
                                    value={otManualEnd2}
                                    onChange={setOtManualEnd2}
                                  />
                                </div>
                              </div>
                            </div>
                          ) : null}
                          {otManualTimesError ? (
                            <p className="text-xs text-rose-600">{otManualTimesError}</p>
                          ) : null}
                        </div>
                      ) : null}
                      <div
                        className={
                          scheduleSegmentCount === 2 ? 'grid gap-3 sm:grid-cols-2' : 'space-y-3'
                        }
                      >
                        {Array.from({ length: scheduleSegmentCount }, (_, index) => (
                          <label className="block text-sm" key={index}>
                            {scheduleSegmentCount === 2 ? `Chi nhánh ca ${index + 1}` : 'Chi nhánh'}
                            <Select
                              className="mt-1 bg-white"
                              value={workScheduleBranchIds[index] ?? ''}
                              onChange={(event) => {
                                editedScheduleBranchRef.current.branch = true;
                                setWorkScheduleBranchIds((current) => {
                                  const next = Array.from(
                                    { length: scheduleSegmentCount },
                                    (_, i) => current[i] ?? branches?.[0]?.id ?? '',
                                  );
                                  next[index] = event.target.value;
                                  return next;
                                });
                              }}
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
                        className="mt-1 bg-white"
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
                        className="mt-1 bg-white"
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
                          className="mt-1 bg-white"
                          type="number"
                          min="1"
                          max="1440"
                          value={overtimeMinutes}
                          onChange={(event) => setOvertimeMinutes(event.target.value)}
                        />
                      </label>
                    ) : (
                      <div className="space-y-2.5 rounded-xl border border-border bg-white/80 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-ink-muted">
                            Khung giờ ca thủ công
                          </span>
                          {!otHasTwoShifts ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              className="h-7 text-xs"
                              onClick={() => setManualShowShift2(true)}
                            >
                              <Plus className="size-3.5" /> Thêm ca 2
                            </Button>
                          ) : null}
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <Label htmlFor="att-self-ot-s1-in">
                              {otHasTwoShifts ? 'Bắt đầu ca 1 *' : 'Bắt đầu ca *'}
                            </Label>
                            <TimeInput
                              id="att-self-ot-s1-in"
                              showSeconds={false}
                              className="mt-1 h-10 bg-white"
                              value={otManualStart1}
                              onChange={setOtManualStart1}
                            />
                          </div>
                          <div>
                            <Label htmlFor="att-self-ot-s1-out">
                              {otHasTwoShifts ? 'Kết thúc ca 1 *' : 'Kết thúc ca *'}
                            </Label>
                            <TimeInput
                              id="att-self-ot-s1-out"
                              showSeconds={false}
                              className="mt-1 h-10 bg-white"
                              value={otManualEnd1}
                              onChange={setOtManualEnd1}
                            />
                          </div>
                        </div>
                        {otHasTwoShifts ? (
                          <div className="space-y-2 rounded-lg border border-dashed border-border bg-white/70 p-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-ink-muted">Ca 2</span>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 text-xs text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                onClick={() => {
                                  setManualShowShift2(false);
                                  setOtManualStart2('');
                                  setOtManualEnd2('');
                                }}
                              >
                                <Trash2 className="size-3.5" /> Xóa ca 2
                              </Button>
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <Label htmlFor="att-self-ot-s2-in">Bắt đầu ca 2 *</Label>
                                <TimeInput
                                  id="att-self-ot-s2-in"
                                  showSeconds={false}
                                  className="mt-1 h-10 bg-white"
                                  value={otManualStart2}
                                  onChange={setOtManualStart2}
                                />
                              </div>
                              <div>
                                <Label htmlFor="att-self-ot-s2-out">Kết thúc ca 2 *</Label>
                                <TimeInput
                                  id="att-self-ot-s2-out"
                                  showSeconds={false}
                                  className="mt-1 h-10 bg-white"
                                  value={otManualEnd2}
                                  onChange={setOtManualEnd2}
                                />
                              </div>
                            </div>
                          </div>
                        ) : null}
                        {otManualTimesError ? (
                          <p className="text-xs text-rose-600">{otManualTimesError}</p>
                        ) : null}
                      </div>
                    )
                  ) : null}
                  <label className="block text-sm font-medium">
                    Lý do
                    <textarea
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      className="mt-1 min-h-24 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm"
                      maxLength={1000}
                    />
                  </label>
                  <div className="space-y-2">
                    <p className="text-sm font-medium">
                      Ảnh minh chứng * ({remainingEvidenceCount}/5)
                    </p>
                    <EvidencePhotoAddButton
                      remainingSlots={Math.max(0, 5 - remainingEvidenceCount)}
                      onAddPhotos={(photos) =>
                        setEvidencePhotos((current) => [...current, ...photos].slice(0, 5))
                      }
                      onProcessingChange={setCompressingPhotos}
                    />
                    {remainingEvidenceCount < 1 ? (
                      <p role="alert" className="text-xs text-rose-600">
                        Bắt buộc giữ ít nhất 1 ảnh minh chứng.
                      </p>
                    ) : null}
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
              ) : (
                <>
                  <div className="grid gap-3 text-sm sm:grid-cols-2">
                    <div>
                      <p className="text-xs text-ink-muted">Ca đề xuất</p>
                      <p className="mt-0.5 font-medium">{proposedAttendanceScheduleSummary}</p>
                    </div>
                    <div>
                      <p className="text-xs text-ink-muted">
                        {proposedAttendanceBranchSummary.secondary
                          ? 'Chi nhánh ca 1'
                          : 'Chi nhánh đề xuất'}
                      </p>
                      <p className="mt-0.5 font-medium">
                        {proposedAttendanceBranchSummary.primary}
                      </p>
                    </div>
                    {proposedAttendanceBranchSummary.secondary ? (
                      <div className="sm:col-span-2">
                        <p className="text-xs text-ink-muted">Chi nhánh ca 2</p>
                        <p className="mt-0.5 font-medium">
                          {proposedAttendanceBranchSummary.secondary}
                        </p>
                      </div>
                    ) : null}
                  </div>

                  {attendanceProposedShiftsDisplay &&
                  (attendanceProposedShiftsDisplay.hasShift1 ||
                    attendanceProposedShiftsDisplay.showShift2) ? (
                    <div
                      className={
                        attendanceProposedShiftsDisplay.showShift2
                          ? 'grid gap-3 border-t border-sky-200/80 pt-3 text-sm sm:grid-cols-2'
                          : 'border-t border-sky-200/80 pt-3 text-sm'
                      }
                    >
                      <div className="rounded-lg border border-sky-200/80 bg-white px-3 py-2.5">
                        <p className="text-xs font-medium text-ink-muted">
                          {attendanceProposedShiftsDisplay.showShift2
                            ? 'Ca 1 đề xuất'
                            : 'Giờ đề xuất'}
                        </p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-medium tabular-nums">
                          <ProposedPunchInline
                            label="In"
                            slot={attendanceProposedShiftsDisplay.shift1.inSlot}
                          />
                          <span className="text-ink-subtle">·</span>
                          <ProposedPunchInline
                            label="Out"
                            slot={attendanceProposedShiftsDisplay.shift1.outSlot}
                          />
                        </p>
                      </div>

                      {attendanceProposedShiftsDisplay.showShift2 &&
                      attendanceProposedShiftsDisplay.shift2 ? (
                        <div className="rounded-lg border border-sky-200/80 bg-white px-3 py-2.5">
                          <p className="text-xs font-medium text-ink-muted">Ca 2 đề xuất</p>
                          <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-medium tabular-nums">
                            <ProposedPunchInline
                              label="In"
                              slot={attendanceProposedShiftsDisplay.shift2.inSlot}
                            />
                            <span className="text-ink-subtle">·</span>
                            <ProposedPunchInline
                              label="Out"
                              slot={attendanceProposedShiftsDisplay.shift2.outSlot}
                            />
                          </p>
                        </div>
                      ) : null}
                    </div>
                  ) : firstItem?.type === 'LATE_ARRIVAL' && firstItem.proposedCheckIn ? (
                    <div className="border-t border-sky-200/80 pt-3 text-sm">
                      <div className="rounded-lg border border-sky-200/80 bg-white px-3 py-2.5">
                        <p className="text-xs font-medium text-ink-muted">Giờ dự kiến đến</p>
                        <p className="mt-1 font-medium tabular-nums">
                          {requestedTime(firstItem.proposedCheckIn)}
                        </p>
                      </div>
                    </div>
                  ) : (firstItem?.type === 'OVERTIME' || firstItem?.type === 'WRONG_SCHEDULE') &&
                    firstItem?.manualScheduleTimes?.startTime &&
                    firstItem?.manualScheduleTimes?.endTime ? (
                    <div
                      className={
                        firstItem.manualScheduleTimes.secondStartTime &&
                        firstItem.manualScheduleTimes.secondEndTime
                          ? 'grid gap-3 border-t border-sky-200/80 pt-3 text-sm sm:grid-cols-2'
                          : 'border-t border-sky-200/80 pt-3 text-sm'
                      }
                    >
                      <div className="rounded-lg border border-sky-200/80 bg-white px-3 py-2.5">
                        <p className="text-xs font-medium text-ink-muted">
                          {firstItem.manualScheduleTimes.secondStartTime &&
                          firstItem.manualScheduleTimes.secondEndTime
                            ? 'Ca 1 thủ công'
                            : 'Khung giờ ca thủ công'}
                        </p>
                        <p className="mt-1 font-medium tabular-nums">
                          <span className="text-ink-muted">Bắt đầu:</span>{' '}
                          {firstItem.manualScheduleTimes.startTime}{' '}
                          <span className="text-ink-subtle">·</span>{' '}
                          <span className="text-ink-muted">Kết thúc:</span>{' '}
                          {firstItem.manualScheduleTimes.endTime}
                        </p>
                      </div>
                      {firstItem.manualScheduleTimes.secondStartTime &&
                      firstItem.manualScheduleTimes.secondEndTime ? (
                        <div className="rounded-lg border border-sky-200/80 bg-white px-3 py-2.5">
                          <p className="text-xs font-medium text-ink-muted">Ca 2 thủ công</p>
                          <p className="mt-1 font-medium tabular-nums">
                            <span className="text-ink-muted">Bắt đầu:</span>{' '}
                            {firstItem.manualScheduleTimes.secondStartTime}{' '}
                            <span className="text-ink-subtle">·</span>{' '}
                            <span className="text-ink-muted">Kết thúc:</span>{' '}
                            {firstItem.manualScheduleTimes.secondEndTime}
                          </p>
                        </div>
                      ) : null}
                    </div>
                  ) : firstItem?.type === 'OVERTIME' && isLegacyMinutesOt ? (
                    <div className="border-t border-sky-200/80 pt-3 text-sm">
                      <div className="rounded-lg border border-sky-200/80 bg-white px-3 py-2.5">
                        <p className="text-xs font-medium text-ink-muted">Làm thêm giờ (OT)</p>
                        <p className="mt-1 font-medium tabular-nums">
                          Đề xuất: {firstItem.overtimeMinutes ?? 0} phút
                          {firstItem.decision === 'APPROVED'
                            ? ` · Đã duyệt: ${firstItem.overtimeApprovedMinutes ?? firstItem.overtimeMinutes ?? 0} phút`
                            : ''}
                        </p>
                      </div>
                    </div>
                  ) : null}

                  <div>
                    <p className="text-sm font-medium">Lý do</p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-ink-muted">
                      {displayAttendance.approvalRequestNote || '—'}
                    </p>
                  </div>

                  {displayAttendance.approvalReviewNote ? (
                    <div className="rounded-lg border border-amber-200/80 bg-amber-50/60 p-3">
                      <p className="text-sm font-medium text-amber-950">
                        Phản hồi quản lý
                        {latestAttendanceDecisionEntry?.actorName
                          ? ` · ${latestAttendanceDecisionEntry.actorName}`
                          : ''}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-sm text-amber-900">
                        {displayAttendance.approvalReviewNote}
                      </p>
                      {latestAttendanceDecisionEntry?.createdAt ? (
                        <p className="mt-1 text-xs text-amber-800/80">
                          {formatVnDateTime(latestAttendanceDecisionEntry.createdAt, 'medium')}
                        </p>
                      ) : null}
                    </div>
                  ) : null}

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
            </ApprovalProposalCard>

            <ApprovalDecisionSection
              canProcess={canProcessAttendance}
              isFinalized={isFinalizedAttendance}
              canWithdraw={canDeleteAttendance}
              withdrawLabel={canWithdrawAttendance ? 'Rút đơn' : 'Xóa đơn'}
              isWithdrawing={isRemovingAttendance}
              onWithdraw={() => setConfirmDeleteAttendanceOpen(true)}
              hideStandaloneWithdraw={editing || managerEditing}
              reviewNote={reviewNote}
              onReviewNoteChange={setReviewNote}
              extraFields={
                firstItem?.type === 'OVERTIME' && isLegacyMinutesOt ? (
                  <label className="block text-sm font-medium text-amber-950">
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
                ) : isManualApprovalItem ? (
                  <div className="space-y-2">
                    <span className="block text-sm font-medium text-amber-950">
                      Khung giờ ca thủ công được duyệt
                    </span>
                    {otHasTwoShifts ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <span className="text-xs text-amber-900">Bắt đầu ca 1</span>
                            <TimeInput
                              showSeconds={false}
                              className="mt-0.5 h-10 bg-white"
                              value={otManualStart1}
                              onChange={setOtManualStart1}
                            />
                          </div>
                          <div>
                            <span className="text-xs text-amber-900">Kết thúc ca 1</span>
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
                            <span className="text-xs text-amber-900">Bắt đầu ca 2</span>
                            <TimeInput
                              showSeconds={false}
                              className="mt-0.5 h-10 bg-white"
                              value={otManualStart2}
                              onChange={setOtManualStart2}
                            />
                          </div>
                          <div>
                            <span className="text-xs text-amber-900">Kết thúc ca 2</span>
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
                          <span className="text-xs text-amber-900">Bắt đầu ca</span>
                          <TimeInput
                            showSeconds={false}
                            className="mt-0.5 h-10 bg-white"
                            value={otManualStart1}
                            onChange={setOtManualStart1}
                          />
                        </div>
                        <div>
                          <span className="text-xs text-amber-900">Kết thúc ca</span>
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
                ) : null
              }
              isSubmitting={reviewRequest.isPending}
              approveDisabled={Boolean(
                (firstItem?.type === 'OVERTIME' &&
                  isLegacyMinutesOt &&
                  ((overtimeApprovedMinutes === '' && !firstItem.overtimeMinutes) ||
                    !Number.isInteger(Number(overtimeApprovedMinutes)) ||
                    Number(overtimeApprovedMinutes) < 0 ||
                    Number(overtimeApprovedMinutes) > 1440)) ||
                  (isManualApprovalItem && Boolean(otManualTimesError)),
              )}
              onReject={() => decide('REJECTED')}
              onNeedsMoreInfo={() => decide('NEEDS_MORE_INFO')}
              onApprove={() => decide('APPROVED')}
              onReopenApproval={() => decide('CANCEL_APPROVAL')}
            />
          </>
        ) : leaveData ? (
          <>
            <ApprovalProposalCard
              typeBadgeLabel={formatLeaveTypeName(leaveData.leaveType.name)}
              canEdit={(canManagerEditLeave && !managerEditing) || (canEditLeave && !editing)}
              onEdit={
                canManagerEditLeave && !managerEditing
                  ? openManagerEdit
                  : canEditLeave && !editing
                    ? () => setEditing(true)
                    : undefined
              }
            >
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
                      disabled={!allowReason}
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
                      placeholder="Nhập ghi chú chỉnh sửa"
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
                <div className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <p className="text-xs text-ink-muted">Từ ngày</p>
                    <p className="mt-0.5 font-medium tabular-nums">
                      {formatVnDate(leaveData.startDate)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-ink-muted">Đến ngày</p>
                    <p className="mt-0.5 font-medium tabular-nums">
                      {formatVnDate(leaveData.endDate)}{' '}
                      <span className="text-xs font-normal text-ink-muted">
                        ({leaveTotalDays} ngày)
                      </span>
                    </p>
                  </div>
                </div>
              )}
              {!managerEditing ? (
                canEditLeave && editing ? (
                  <label className="block text-sm font-medium">
                    Lý do
                    <Textarea
                      value={leaveReason}
                      onChange={(event) => setLeaveReason(event.target.value)}
                      className="mt-1 min-h-24 bg-white"
                    />
                  </label>
                ) : (
                  <div>
                    <p className="text-sm font-medium">Lý do</p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-ink-muted">
                      {leaveData.reason || '—'}
                    </p>
                  </div>
                )
              ) : null}
              {!managerEditing && !editing && latestLeaveReviewEvent?.comment ? (
                <div className="rounded-lg border border-amber-200/80 bg-amber-50/60 p-3">
                  <p className="text-sm font-medium text-amber-950">
                    Phản hồi quản lý
                    {latestLeaveReviewEvent.actor?.fullName
                      ? ` · ${latestLeaveReviewEvent.actor.fullName}`
                      : ''}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-amber-900">
                    {latestLeaveReviewEvent.comment}
                  </p>
                  {latestLeaveReviewEvent.createdAt ? (
                    <p className="mt-1 text-xs text-amber-800/80">
                      {formatVnDateTime(latestLeaveReviewEvent.createdAt, 'medium')}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {editing && canEditLeave ? (
                <div className="space-y-2">
                  <p className="text-sm font-medium">
                    {leaveData.documentUrl
                      ? `Ảnh minh chứng (${(leaveData.evidencePhotos?.length ?? 0) + leavePhotos.length}/5)`
                      : `Ảnh minh chứng * (${(leaveData.evidencePhotos?.length ?? 0) + leavePhotos.length}/5)`}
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
                  {!leaveData.documentUrl &&
                  (leaveData.evidencePhotos?.length ?? 0) + leavePhotos.length < 1 ? (
                    <p role="alert" className="text-xs text-rose-600">
                      Bắt buộc đính kèm ít nhất 1 ảnh minh chứng.
                    </p>
                  ) : null}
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
              {!editing && (leaveData.evidencePhotos?.length ?? 0) > 0 ? (
                <div>
                  <p className="mb-2 text-sm font-medium">
                    Ảnh minh chứng ({leaveData.evidencePhotos?.length})
                  </p>
                  {leaveDetailQuery.isLoading ? (
                    <p className="text-xs text-ink-muted">Đang tải ảnh minh chứng…</p>
                  ) : (
                    <EvidencePhotoGrid
                      photos={leaveData.evidencePhotos ?? []}
                      altPrefix="Ảnh minh chứng"
                    />
                  )}
                </div>
              ) : null}
              {!editing && leaveData.documentDownloadUrl ? (
                <div>
                  <p className="mb-2 flex items-center gap-1.5 text-sm font-medium">
                    <Paperclip className="size-4" aria-hidden="true" />
                    Tệp minh chứng đính kèm
                  </p>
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
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-2 text-sm font-medium text-ink hover:bg-canvas/70"
                    >
                      <ExternalLink className="size-4" aria-hidden="true" />
                      Mở / Tải tệp đính kèm
                    </a>
                  )}
                </div>
              ) : null}
              {canEditLeave && editing ? (
                <div className="flex justify-end gap-2">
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
                      !leaveEndDate ||
                      (!leaveData.documentUrl &&
                        (leaveData.evidencePhotos?.length ?? 0) + leavePhotos.length < 1)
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
                </div>
              ) : null}
            </ApprovalProposalCard>

            <ApprovalDecisionSection
              canProcess={canProcessLeave}
              isFinalized={isFinalizedLeave}
              canWithdraw={canRemoveLeave}
              withdrawLabel={canWithdrawOwnLeave ? 'Rút đơn' : 'Xóa đơn'}
              isWithdrawing={isRemovingLeave}
              onWithdraw={() => setConfirmDeleteLeaveOpen(true)}
              hideStandaloneWithdraw={editing || managerEditing}
              reviewNote={reviewNote}
              onReviewNoteChange={setReviewNote}
              isSubmitting={decideLeave.isPending}
              onReject={() => decideLeaveRequest('REJECTED')}
              onNeedsMoreInfo={() => decideLeaveRequest('NEEDS_MORE_INFO')}
              onApprove={() => decideLeaveRequest('APPROVED')}
              onReopenApproval={() => decideLeaveRequest('CANCEL_APPROVAL')}
            />
          </>
        ) : null}
      </ApprovalDetailModalShell>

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
                        <p className="text-ink-muted">In</p>
                        <p>{formatVnTime(session.checkInAt)}</p>
                      </div>
                      <div>
                        <p className="text-ink-muted">Out</p>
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
    </>
  );
}

export function LeaveRequestDialog({
  open,
  onOpenChange,
  request,
  onUpdated,
  code,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: LeaveRequest | null;
  onUpdated?: (updated: UpdateWorkApprovalRequestResponse) => void;
  code?: string;
}) {
  return (
    <ApprovalRequestDialog
      open={open}
      code={code}
      onOpenChange={onOpenChange}
      value={request ? { kind: 'LEAVE', request } : null}
      onUpdated={onUpdated}
    />
  );
}
