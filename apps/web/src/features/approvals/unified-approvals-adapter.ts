'use client';

import { useMemo } from 'react';
import type { BadgeProps } from '@/components/ui/badge';
import {
  useWorkApprovalRequestsSummary,
  type AttendanceCorrectionRequest,
  type AttendanceCorrectionType,
  type AttendanceRecord,
  type UnifiedAttendanceApprovalDetailItem,
  type UnifiedWorkApprovalItem,
  type UnifiedWorkApprovalStatus,
  type WorkApprovalCategory,
  type WorkApprovalCountsByStatus,
  type WorkApprovalListFilters,
  type WorkApprovalSource,
  type WorkApprovalViewMode,
} from '@/features/attendance/api';
import { formatLeaveTypeName, type LeaveRequest } from '@/features/leave/api';
import { formatVnTime } from '@/lib/vn-time';
import { formatWorkApprovalCode } from '@nexus/shared';

export type UnifiedApprovalSource = WorkApprovalSource;
export type UnifiedApprovalCategory = WorkApprovalCategory;
export type UnifiedApprovalStatus = UnifiedWorkApprovalStatus;
export type UnifiedApprovalViewMode = WorkApprovalViewMode;

export type UnifiedApprovalRaw =
  | { kind: 'CORRECTION'; request: AttendanceCorrectionRequest }
  | { kind: 'LEAVE'; request: LeaveRequest }
  | { kind: 'ATTENDANCE'; request: AttendanceRecord };

export interface EmployeeBranchHint {
  branchId: string;
  branchName: string;
}

export const EMPTY_COUNTS_BY_STATUS: WorkApprovalCountsByStatus = {
  ALL: 0,
  PENDING: 0,
  NEEDS_MORE_INFO: 0,
  APPROVED: 0,
  REJECTED: 0,
  WITHDRAWN: 0,
};

/**
 * Frontend unified record backed directly by `@nexus/shared`'s
 * `UnifiedWorkApprovalItem` from `GET /api/v1/attendance/work-approval-requests/summary`.
 */
export interface UnifiedApprovalItem {
  key: string;
  id: string;
  /** Mã ngắn hiển thị/sao chép (Item 1023). */
  code: string;
  source: UnifiedApprovalSource;
  requestType: string;
  category: UnifiedApprovalCategory;
  typeLabel: string;
  typeTone: NonNullable<BadgeProps['tone']>;
  status: UnifiedApprovalStatus;
  employeeId: string;
  employee: {
    id: string;
    fullName: string;
    employeeNo: string;
    primaryBranchId?: string | null;
  };
  attendanceId: string | null;
  workDate: string;
  startDate: string;
  endDate: string;
  totalDays: number;
  workScheduleName: string | null;
  branchId: string | null;
  branchName: string | null;
  secondBranchId: string | null;
  secondBranchName: string | null;
  isCoverBranch: boolean;
  proposedCheckIn: string | null;
  proposedCheckOut: string | null;
  proposedCheckIn2: string | null;
  proposedCheckOut2: string | null;
  overtimeMinutes: number | null;
  overtimeApprovedMinutes: number | null;
  leaveTypeName: string | null;
  detailPrimary: string;
  detailSecondary: string | null;
  reason: string;
  evidenceCount: number;
  hasDocument: boolean;
  createdAt: string;
  sortTimestamp: number;
  raw: UnifiedApprovalRaw;
}

export interface UnifiedApprovalAdapterOptions {
  enabled: boolean;
  view: UnifiedApprovalViewMode;
  status?: string;
  source?: string;
  requestType?: string;
  category?: string;
  employeeIds?: string[];
  branchId?: string;
  from?: string;
  to?: string;
  search?: string;
  page: number;
  pageSize: number;
  employeeBranchMap?: Map<string, EmployeeBranchHint>;
}

export const UNIFIED_CATEGORY_OPTIONS: Array<{
  value: '' | UnifiedApprovalCategory;
  label: string;
}> = [
  { value: '', label: 'Tất cả loại phiếu' },
  { value: 'LEAVE', label: 'Nghỉ phép' },
  { value: 'MISSED_PUNCH', label: 'Bù công' },
  { value: 'SCHEDULE_CHANGE', label: 'Đổi ca' },
  { value: 'LATE_EARLY', label: 'Đi muộn / Về sớm' },
  { value: 'OVERTIME', label: 'Làm thêm' },
  { value: 'INCIDENT', label: 'Sự cố chấm công' },
  { value: 'OTHER', label: 'Khác' },
];

const ATTENDANCE_TYPE_META: Record<
  string,
  {
    label: string;
    category: UnifiedApprovalCategory;
    tone: NonNullable<BadgeProps['tone']>;
  }
> = {
  MISSED_PUNCH: { label: 'Bù công', category: 'MISSED_PUNCH', tone: 'cyan' },
  SCHEDULE_CHANGE: {
    label: 'Đổi ca',
    category: 'SCHEDULE_CHANGE',
    tone: 'cyan',
  },
  WRONG_SCHEDULE: {
    label: 'Đổi ca',
    category: 'SCHEDULE_CHANGE',
    tone: 'cyan',
  },
  LATE_ARRIVAL: {
    label: 'Đi muộn',
    category: 'LATE_EARLY',
    tone: 'amber',
  },
  EARLY_LEAVE: {
    label: 'Về sớm',
    category: 'LATE_EARLY',
    tone: 'amber',
  },
  OVERTIME: {
    label: 'Làm thêm',
    category: 'OVERTIME',
    tone: 'amber',
  },
  GPS_UNAVAILABLE: {
    label: 'Lỗi GPS',
    category: 'INCIDENT',
    tone: 'pink',
  },
  GPS_PERMISSION_DENIED: {
    label: 'Chưa cấp GPS',
    category: 'INCIDENT',
    tone: 'pink',
  },
  OUTSIDE_GEOFENCE: {
    label: 'Ngoài điểm chấm',
    category: 'INCIDENT',
    tone: 'pink',
  },
  CAMERA_PERMISSION_DENIED: {
    label: 'Lỗi camera',
    category: 'INCIDENT',
    tone: 'pink',
  },
  FACE_UNRECOGNIZED: {
    label: 'Lỗi khuôn mặt',
    category: 'INCIDENT',
    tone: 'pink',
  },
  MANUAL_ATTENDANCE: {
    label: 'Chấm công thủ công',
    category: 'INCIDENT',
    tone: 'pink',
  },
  OTHER: {
    label: 'Khác',
    category: 'OTHER',
    tone: 'neutral',
  },
};

function formatShiftInline(checkIn?: string | null, checkOut?: string | null): string {
  const i = formatVnTime(checkIn, { seconds: false });
  const o = formatVnTime(checkOut, { seconds: false });
  if (!i && !o) return '';
  return `${i || '—'} – ${o || '—'}`;
}

function toTimestamp(value?: string | null): number {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

function resolveTypeMeta(type?: string | null) {
  if (!type) return ATTENDANCE_TYPE_META.OTHER;
  return ATTENDANCE_TYPE_META[type] ?? ATTENDANCE_TYPE_META.OTHER;
}

function toRecordApprovalItems(
  items?: UnifiedAttendanceApprovalDetailItem[] | null,
): AttendanceRecord['approvalItems'] {
  if (!items?.length) return [];
  return items.map((entry) => ({
    type: entry.type,
    decision: entry.decision,
    note: entry.note ?? undefined,
    proposedCheckIn: entry.proposedCheckIn ?? undefined,
    proposedCheckOut: entry.proposedCheckOut ?? undefined,
    proposedCheckIn2: entry.proposedCheckIn2 ?? undefined,
    proposedCheckOut2: entry.proposedCheckOut2 ?? undefined,
    workScheduleId: entry.workScheduleId ?? undefined,
    workScheduleBranchIds: entry.workScheduleBranchIds,
    workScheduleName: entry.workScheduleName ?? undefined,
    branchLocationId: entry.branchLocationId ?? undefined,
    targetEmployeeId: entry.targetEmployeeId ?? undefined,
    overtimeMinutes: entry.overtimeMinutes ?? undefined,
    overtimeApprovedMinutes: entry.overtimeApprovedMinutes ?? undefined,
    manualScheduleTimes: entry.manualScheduleTimes
      ? {
          startTime: entry.manualScheduleTimes.startTime,
          endTime: entry.manualScheduleTimes.endTime,
          ...(entry.manualScheduleTimes.secondStartTime
            ? { secondStartTime: entry.manualScheduleTimes.secondStartTime }
            : {}),
          ...(entry.manualScheduleTimes.secondEndTime
            ? { secondEndTime: entry.manualScheduleTimes.secondEndTime }
            : {}),
        }
      : undefined,
    missingPunchPenalty: entry.missingPunchPenalty ?? undefined,
  }));
}

export function unifiedItemToCorrectionRequest(
  item: UnifiedWorkApprovalItem,
): AttendanceCorrectionRequest {
  const status: AttendanceCorrectionRequest['status'] =
    item.status === 'WITHDRAWN' ? 'REJECTED' : item.status;

  return {
    id: item.id,
    requestType: item.requestType as AttendanceCorrectionType,
    employeeId: item.employeeId,
    attendanceId: item.attendanceId,
    workDate: item.workDate,
    workScheduleId: item.workScheduleId,
    workSchedule: item.workSchedule,
    branchId: item.branchId,
    branch: item.branch,
    branchLocationId: item.branchLocationId,
    branchLocation: item.branchLocation,
    secondBranchId: item.secondBranchId,
    secondBranch: item.secondBranch,
    secondBranchLocationId: item.secondBranchLocationId,
    secondBranchLocation: item.secondBranchLocation,
    proposedCheckIn: item.proposedCheckIn,
    proposedCheckOut: item.proposedCheckOut,
    proposedCheckIn2: item.proposedCheckIn2,
    proposedCheckOut2: item.proposedCheckOut2,
    overtimeMinutes: item.overtimeMinutes,
    overtimeApprovedMinutes: item.overtimeApprovedMinutes,
    reason: item.reason,
    status,
    reviewNote: item.reviewNote,
    reviewedById: item.reviewedById,
    reviewedBy: item.reviewedBy,
    reviewedAt: item.reviewedAt,
    evidencePhoto: item.evidencePhoto,
    evidencePhotos: item.evidencePhotos,
    hasEvidencePhoto: item.hasEvidencePhoto,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    history: (item.history ?? []).map((entry) => ({
      id: entry.id,
      action: entry.action,
      note: entry.note,
      actorId: entry.actorId,
      actorName: entry.actorName,
      createdAt: entry.createdAt,
      ...(entry.editedByManager ? { editedByManager: true } : {}),
      ...(entry.editNote !== undefined ? { editNote: entry.editNote } : {}),
      ...(entry.changes?.length ? { changes: entry.changes } : {}),
    })) as AttendanceCorrectionRequest['history'],
    employee: item.employee,
    actual: item.actual ?? null,
    effective: item.effective ?? null,
    appliedSources: item.appliedSources ?? [],
  };
}

export function unifiedItemToLeaveRequest(item: UnifiedWorkApprovalItem): LeaveRequest {
  return {
    id: item.id,
    startDate: item.startDate,
    endDate: item.endDate,
    reason: item.reason,
    documentUrl: item.documentUrl,
    documentDownloadUrl: item.documentDownloadUrl ?? null,
    evidencePhotos: item.evidencePhotos ?? [],
    status: item.status,
    currentStep: 1,
    createdAt: item.createdAt,
    employee: {
      id: item.employee.id,
      fullName: item.employee.fullName,
      employeeNo: item.employee.employeeNo,
    },
    leaveType: item.leaveType ?? {
      id: item.leaveTypeId ?? '',
      name: 'Nghỉ phép',
      requiresDoc: false,
    },
    events: (item.history ?? []).map((entry) => ({
      id: entry.id,
      action: entry.action,
      actorUserId: entry.actorId,
      actor: entry.actorName ? { id: entry.actorId ?? '', fullName: entry.actorName } : null,
      comment: entry.note,
      createdAt: entry.createdAt,
      ...(entry.editedByManager ? { editedByManager: true } : {}),
      ...(entry.editNote !== undefined ? { editNote: entry.editNote } : {}),
      ...(entry.changes?.length ? { changes: entry.changes } : {}),
    })) as LeaveRequest['events'],
  };
}

export function unifiedItemToAttendanceRecord(item: UnifiedWorkApprovalItem): AttendanceRecord {
  const meta = item.attendanceApproval;
  const fallbackApprovalStatus: AttendanceRecord['approvalStatus'] =
    item.status === 'APPROVED'
      ? 'APPROVED'
      : item.status === 'REJECTED' || item.status === 'WITHDRAWN'
        ? 'REJECTED'
        : 'PENDING';
  const fallbackDisplayStatus: AttendanceRecord['approvalDisplayStatus'] =
    item.status === 'WITHDRAWN' ? 'REJECTED' : item.status;

  const rawApprovalItems = meta?.approvalItems ?? item.approvalItems ?? [];
  const rawEvidencePhotos = meta?.approvalEvidencePhotos?.length
    ? meta.approvalEvidencePhotos
    : (item.evidencePhotos ?? []);
  const rawReasons = (meta?.approvalReasons ?? []) as NonNullable<
    AttendanceRecord['approvalReasons']
  >;

  return {
    id: item.attendanceId ?? item.id,
    workDate: item.workDate,
    checkInAt: meta?.checkInAt ?? item.checkInAt ?? null,
    checkOutAt: meta?.checkOutAt ?? item.checkOutAt ?? null,
    status: item.status,
    livenessPassed: true,
    approvalStatus: meta?.approvalStatus ?? fallbackApprovalStatus,
    approvalDisplayStatus: meta?.approvalDisplayStatus ?? fallbackDisplayStatus,
    exceptionType: (meta?.exceptionType ??
      item.exceptionType ??
      null) as AttendanceRecord['exceptionType'],
    approvalReasons: rawReasons,
    approvalItems: toRecordApprovalItems(rawApprovalItems),
    approvalRequestNote: meta?.approvalRequestNote ?? item.reason,
    approvalReviewNote: meta?.approvalReviewNote ?? item.reviewNote,
    approvalEvidencePhotos: rawEvidencePhotos,
    manualWorkScheduleName: meta?.manualWorkScheduleName ?? item.workSchedule?.name ?? null,
    workScheduleName: item.workSchedule?.name ?? meta?.manualWorkScheduleName ?? null,
    attendanceBranchName: meta?.attendanceBranchName ?? item.branch?.name ?? null,
    sessions: (meta?.sessions ?? []).map((session) => ({
      id: session.id,
      sequence: session.sequence,
      checkInAt: session.checkInAt,
      checkOutAt: session.checkOutAt,
      checkOutUpdateCount: 0,
      checkInLocationId: session.checkInLocationId,
      checkOutLocationId: session.checkOutLocationId,
      attendanceBranchName: session.attendanceBranchName,
      source: session.source,
      editedById: session.editedById ?? null,
      editedAt: session.editedAt ?? null,
    })),
    actual: item.actual ?? meta?.actual ?? null,
    effective: item.effective ?? meta?.effective ?? null,
    appliedSources: item.appliedSources ?? meta?.appliedSources ?? [],
    employee: {
      id: item.employee.id,
      fullName: item.employee.fullName,
      employeeNo: item.employee.employeeNo,
    },
  };
}

export function mapUnifiedWorkApprovalItem(
  item: UnifiedWorkApprovalItem,
  employeeBranchMap?: Map<string, EmployeeBranchHint>,
): UnifiedApprovalItem {
  const empId = item.employee?.id ?? item.employeeId;
  const branchHint = empId ? employeeBranchMap?.get(empId) : undefined;
  const primaryBranchId = item.employee?.primaryBranchId ?? branchHint?.branchId ?? null;
  const workDate = item.workDate.slice(0, 10);
  const startDate = (item.startDate || item.workDate).slice(0, 10);
  const endDate = (item.endDate || item.workDate).slice(0, 10);

  if (item.source === 'LEAVE') {
    const leaveRequest = unifiedItemToLeaveRequest(item);
    const leaveTypeName = formatLeaveTypeName(item.leaveType?.name) || 'Nghỉ phép';
    const totalDays = Math.max(1, item.totalDays || 1);
    const branchId = item.branchId ?? item.branch?.id ?? primaryBranchId;
    const branchName = item.branch?.name ?? branchHint?.branchName ?? null;
    const evidenceCount = item.evidencePhotos?.length
      ? item.evidencePhotos.length
      : item.hasEvidencePhoto
        ? 1
        : 0;

    return {
      key: `leave:${item.id}`,
      id: item.id,
      code: item.code ?? formatWorkApprovalCode('LEAVE', item.id),
      source: 'LEAVE',
      requestType: 'LEAVE',
      category: 'LEAVE',
      typeLabel: leaveTypeName,
      typeTone: 'purple',
      status: item.status,
      employeeId: empId,
      employee: {
        id: empId,
        fullName: item.employee.fullName,
        employeeNo: item.employee.employeeNo,
        primaryBranchId,
      },
      attendanceId: null,
      workDate: startDate,
      startDate,
      endDate,
      totalDays,
      workScheduleName: null,
      branchId,
      branchName,
      secondBranchId: null,
      secondBranchName: null,
      isCoverBranch: false,
      proposedCheckIn: null,
      proposedCheckOut: null,
      proposedCheckIn2: null,
      proposedCheckOut2: null,
      overtimeMinutes: null,
      overtimeApprovedMinutes: null,
      leaveTypeName,
      detailPrimary: `${leaveTypeName} · ${totalDays} ngày`,
      detailSecondary: branchName,
      reason: item.reason ?? '',
      evidenceCount,
      hasDocument: Boolean(item.documentUrl),
      createdAt: item.createdAt,
      sortTimestamp: toTimestamp(item.createdAt) || toTimestamp(startDate),
      raw: { kind: 'LEAVE', request: leaveRequest },
    };
  }

  if (item.source === 'CORRECTION') {
    const correctionRequest = unifiedItemToCorrectionRequest(item);
    const meta = resolveTypeMeta(item.requestType);
    const branchId = item.branchId ?? item.branch?.id ?? null;
    const secondBranchId = item.secondBranchId ?? item.secondBranch?.id ?? null;
    const branchName = item.branch?.name ?? branchHint?.branchName ?? null;
    const secondBranchName = item.secondBranch?.name ?? null;
    const isCoverBranch = Boolean(
      primaryBranchId &&
        ((branchId && branchId !== primaryBranchId) ||
          (secondBranchId && secondBranchId !== primaryBranchId)),
    );

    const shift1 = formatShiftInline(item.proposedCheckIn, item.proposedCheckOut);
    const shift2 = formatShiftInline(item.proposedCheckIn2, item.proposedCheckOut2);
    const schedulePart = item.workSchedule?.name ?? null;
    const branchPart = [
      branchName,
      secondBranchName && secondBranchName !== branchName ? `Ca 2: ${secondBranchName}` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    const timeParts: string[] = [];
    if (shift1) timeParts.push(shift2 ? `Ca 1: ${shift1}` : shift1);
    if (shift2) timeParts.push(`Ca 2: ${shift2}`);
    if (item.overtimeMinutes) {
      const otText =
        item.overtimeApprovedMinutes !== null &&
        item.overtimeApprovedMinutes !== undefined &&
        item.status === 'APPROVED'
          ? `OT ${item.overtimeApprovedMinutes}/${item.overtimeMinutes}p`
          : `OT ${item.overtimeMinutes}p`;
      timeParts.push(otText);
    }

    const detailPrimary = [schedulePart, branchPart].filter(Boolean).join(' · ') || '—';
    const detailSecondary = timeParts.length > 0 ? timeParts.join(' · ') : null;
    const evidenceCount = item.evidencePhotos?.length
      ? item.evidencePhotos.length
      : item.evidencePhoto || item.hasEvidencePhoto
        ? 1
        : 0;

    return {
      key: `correction:${item.id}`,
      id: item.id,
      code: item.code ?? formatWorkApprovalCode('CORRECTION', item.id),
      source: 'CORRECTION',
      requestType: item.requestType,
      category: meta.category,
      typeLabel: meta.label,
      typeTone: meta.tone,
      status: item.status,
      employeeId: empId,
      employee: {
        id: empId,
        fullName: item.employee.fullName,
        employeeNo: item.employee.employeeNo,
        primaryBranchId,
      },
      attendanceId: item.attendanceId ?? null,
      workDate,
      startDate: workDate,
      endDate: workDate,
      totalDays: 1,
      workScheduleName: schedulePart,
      branchId,
      branchName,
      secondBranchId,
      secondBranchName,
      isCoverBranch,
      proposedCheckIn: item.proposedCheckIn ?? null,
      proposedCheckOut: item.proposedCheckOut ?? null,
      proposedCheckIn2: item.proposedCheckIn2 ?? null,
      proposedCheckOut2: item.proposedCheckOut2 ?? null,
      overtimeMinutes: item.overtimeMinutes ?? null,
      overtimeApprovedMinutes: item.overtimeApprovedMinutes ?? null,
      leaveTypeName: null,
      detailPrimary,
      detailSecondary,
      reason: item.reason ?? '',
      evidenceCount,
      hasDocument: false,
      createdAt: item.createdAt,
      sortTimestamp: toTimestamp(item.createdAt) || toTimestamp(workDate),
      raw: { kind: 'CORRECTION', request: correctionRequest },
    };
  }

  // source === "ATTENDANCE"
  const attendanceRecord = unifiedItemToAttendanceRecord(item);
  const metaObj = item.attendanceApproval;
  const approvalItems = metaObj?.approvalItems ?? item.approvalItems ?? [];
  const firstItem = approvalItems[0];
  const primaryType =
    item.requestType ||
    firstItem?.type ||
    metaObj?.exceptionType ||
    item.exceptionType ||
    (metaObj?.isManualAttendance ? 'MANUAL_ATTENDANCE' : 'OTHER');
  const typeMeta = resolveTypeMeta(primaryType);

  const scheduleName =
    firstItem?.workScheduleName ??
    metaObj?.manualWorkScheduleName ??
    item.workSchedule?.name ??
    null;
  const branchName =
    metaObj?.attendanceBranchName ??
    item.branch?.name ??
    metaObj?.sessions?.[0]?.attendanceBranchName ??
    branchHint?.branchName ??
    null;
  const branchId = item.branchId ?? item.branch?.id ?? primaryBranchId;

  const itemDetails: string[] = [];
  if (approvalItems.length) {
    for (const entry of approvalItems) {
      if (entry.type === 'WRONG_SCHEDULE' && entry.workScheduleName) {
        itemDetails.push(`Ca mới: ${entry.workScheduleName}`);
      } else if (entry.type === 'OVERTIME') {
        if (entry.manualScheduleTimes?.startTime && entry.manualScheduleTimes?.endTime) {
          const m = entry.manualScheduleTimes;
          itemDetails.push(
            m.secondStartTime && m.secondEndTime
              ? `Ca 1: ${m.startTime}–${m.endTime} · Ca 2: ${m.secondStartTime}–${m.secondEndTime}`
              : `Ca: ${m.startTime}–${m.endTime}`,
          );
        } else {
          const mins = entry.overtimeMinutes ?? 0;
          itemDetails.push(
            entry.decision === 'APPROVED' && entry.overtimeApprovedMinutes != null
              ? `OT ${entry.overtimeApprovedMinutes}/${mins}p`
              : `OT ${mins}p`,
          );
        }
      } else if (entry.type === 'LATE_ARRIVAL' && entry.proposedCheckIn) {
        itemDetails.push(`Giờ vào: ${formatVnTime(entry.proposedCheckIn, { seconds: false })}`);
      } else if (entry.type === 'MISSED_PUNCH') {
        const s1 = formatShiftInline(entry.proposedCheckIn, entry.proposedCheckOut);
        const s2 = formatShiftInline(entry.proposedCheckIn2, entry.proposedCheckOut2);
        if (s1) itemDetails.push(s2 ? `Ca 1: ${s1}` : s1);
        if (s2) itemDetails.push(`Ca 2: ${s2}`);
      } else if (approvalItems.length > 1) {
        itemDetails.push(resolveTypeMeta(entry.type).label);
      }
    }
  } else if (metaObj?.checkInAt || metaObj?.checkOutAt || item.checkInAt || item.checkOutAt) {
    const actual = formatShiftInline(
      metaObj?.checkInAt ?? item.checkInAt,
      metaObj?.checkOutAt ?? item.checkOutAt,
    );
    if (actual) itemDetails.push(actual);
  }

  const detailPrimary = [scheduleName, branchName].filter(Boolean).join(' · ') || typeMeta.label;
  const detailSecondary = itemDetails.length > 0 ? itemDetails.join(' · ') : null;
  const reason =
    metaObj?.approvalRequestNote?.trim() ||
    firstItem?.note?.trim() ||
    item.reason?.trim() ||
    typeMeta.label;
  const evidenceCount = metaObj?.approvalEvidencePhotos?.length
    ? metaObj.approvalEvidencePhotos.length
    : item.evidencePhotos?.length
      ? item.evidencePhotos.length
      : item.hasEvidencePhoto
        ? 1
        : 0;

  return {
    key: `attendance:${item.id}`,
    id: item.id,
    code: item.code ?? formatWorkApprovalCode('ATTENDANCE', item.id),
    source: 'ATTENDANCE',
    requestType: primaryType,
    category: typeMeta.category,
    typeLabel: typeMeta.label,
    typeTone: typeMeta.tone,
    status: item.status,
    employeeId: empId,
    employee: {
      id: empId,
      fullName: item.employee.fullName,
      employeeNo: item.employee.employeeNo,
      primaryBranchId,
    },
    attendanceId: item.attendanceId ?? item.id,
    workDate,
    startDate: workDate,
    endDate: workDate,
    totalDays: 1,
    workScheduleName: scheduleName,
    branchId,
    branchName,
    secondBranchId: null,
    secondBranchName: null,
    isCoverBranch: false,
    proposedCheckIn: firstItem?.proposedCheckIn ?? metaObj?.checkInAt ?? item.checkInAt ?? null,
    proposedCheckOut: firstItem?.proposedCheckOut ?? metaObj?.checkOutAt ?? item.checkOutAt ?? null,
    proposedCheckIn2: firstItem?.proposedCheckIn2 ?? null,
    proposedCheckOut2: firstItem?.proposedCheckOut2 ?? null,
    overtimeMinutes: firstItem?.overtimeMinutes ?? item.overtimeMinutes ?? null,
    overtimeApprovedMinutes:
      firstItem?.overtimeApprovedMinutes ?? item.overtimeApprovedMinutes ?? null,
    leaveTypeName: null,
    detailPrimary,
    detailSecondary,
    reason,
    evidenceCount,
    hasDocument: false,
    createdAt: item.createdAt,
    sortTimestamp: toTimestamp(item.createdAt) || toTimestamp(workDate),
    raw: { kind: 'ATTENDANCE', request: attendanceRecord },
  };
}

/**
 * Phase FE 2 unified adapter:
 * Consumes the single live endpoint `GET /api/v1/attendance/work-approval-requests/summary`
 * covering CORRECTION + LEAVE + ATTENDANCE with server-side filtering, real pagination,
 * and pre-status `countsByStatus`.
 */
export function useUnifiedApprovalsAdapter({
  enabled,
  view,
  status,
  source,
  requestType,
  category,
  employeeIds,
  branchId,
  from,
  to,
  search,
  page,
  pageSize,
  employeeBranchMap,
}: UnifiedApprovalAdapterOptions) {
  const queryFilters = useMemo<WorkApprovalListFilters>(
    () => ({
      view,
      status: status || undefined,
      source: source || undefined,
      requestType: requestType || undefined,
      category: category || undefined,
      employeeId: view !== 'mine' && employeeIds?.length ? employeeIds.join(',') : undefined,
      branchId: branchId || undefined,
      from: from || undefined,
      to: to || undefined,
      search: search || undefined,
      page,
      pageSize,
    }),
    [
      branchId,
      category,
      employeeIds,
      from,
      page,
      pageSize,
      requestType,
      search,
      source,
      status,
      to,
      view,
    ],
  );

  const summaryQuery = useWorkApprovalRequestsSummary(queryFilters, enabled);

  const items = useMemo<UnifiedApprovalItem[]>(() => {
    const rawItems = summaryQuery.data?.items ?? [];
    return rawItems.map((entry) => mapUnifiedWorkApprovalItem(entry, employeeBranchMap));
  }, [employeeBranchMap, summaryQuery.data?.items]);

  const countsByStatus = summaryQuery.data?.countsByStatus ?? EMPTY_COUNTS_BY_STATUS;
  const total = summaryQuery.data?.total ?? 0;
  const resolvedPage = summaryQuery.data?.page ?? page;
  const resolvedPageSize = summaryQuery.data?.pageSize ?? pageSize;
  const totalPages = summaryQuery.data?.totalPages ?? 0;

  return {
    items,
    total,
    page: resolvedPage,
    pageSize: resolvedPageSize,
    totalPages,
    countsByStatus,
    isLoading: enabled && summaryQuery.isLoading,
    isFetching: enabled && summaryQuery.isFetching,
  };
}
