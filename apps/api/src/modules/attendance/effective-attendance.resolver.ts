import { Injectable } from '@nestjs/common';
import {
  DEFAULT_COMPANY_TIMEZONE,
  isoDateInTimeZone,
  loadCompanyTimezone,
  minutesInTimeZone,
  resolveSafeTimezone,
  workDateFromIsoDate,
} from '../../common/utils/company-time';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { PrismaService } from '../../core/prisma/prisma.service';
import { registerPrismaModelWriteHook } from '../../core/prisma/prisma-write-hooks';
import { type AttendanceStatusFlag, evaluateAttendanceStatusFlags } from './attendance-status.util';

export type AttendanceSessionSourceType = 'ACTUAL_PUNCH' | 'ADMIN_EDIT' | 'LEGACY';
export type EffectiveAttendanceSessionSourceType = AttendanceSessionSourceType | 'APPROVED_OVERLAY';

export type EffectiveAppliedDomain =
  | 'LEAVE'
  | 'SCHEDULE_BRANCH'
  | 'PUNCH_TIME'
  | 'PENALTY_OVERTIME';

export type EffectiveAppliedSourceKind =
  | 'CORRECTION'
  | 'EXCEPTION'
  | 'LEAVE'
  | 'LEGACY_ATTENDANCE_APPROVAL';

export interface EffectiveAppliedSource {
  source: EffectiveAppliedSourceKind;
  domain: EffectiveAppliedDomain;
  requestId: string;
  requestType: string;
  reviewedAt: string | null;
  label: string;
}

export interface ResolvedAttendanceSessionLayer {
  id: string | null;
  sequence: number;
  checkInAt: string | null;
  checkOutAt: string | null;
  checkInLocationId: string | null;
  checkOutLocationId: string | null;
  checkInBranchId: string | null;
  checkInBranchCode: string | null;
  checkInBranchName: string | null;
  checkOutBranchId: string | null;
  checkOutBranchCode: string | null;
  checkOutBranchName: string | null;
  attendanceBranchName: string | null;
  source: EffectiveAttendanceSessionSourceType;
  editedById?: string | null;
  editedAt?: string | null;
  checkInOverriddenByRequestId?: string | null;
  checkOutOverriddenByRequestId?: string | null;
}

export interface ResolvedScheduleLayer {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  secondStartTime: string | null;
  secondEndTime: string | null;
  source:
    | 'APPROVED_REQUEST'
    | 'MANUAL_TIMES'
    | 'MANUAL_SCHEDULE'
    | 'ROSTER'
    | 'OVERRIDE'
    | 'ASSIGNMENT';
  branchIds?: string[];
  branchNames?: string[];
}

export type AttendancePunchCompleteness = 'NONE' | 'PARTIAL' | 'COMPLETE';

export interface ResolvedAttendanceActualLayer {
  attendanceId: string | null;
  checkInAt: string | null;
  checkOutAt: string | null;
  checkInLocationId: string | null;
  checkOutLocationId: string | null;
  branchId: string | null;
  branchCode: string | null;
  branchName: string | null;
  attendanceBranchName: string | null;
  schedule: ResolvedScheduleLayer | null;
  status: string | null;
  hasAdminEdit: boolean;
  punchCompleteness: AttendancePunchCompleteness;
  sessions: ResolvedAttendanceSessionLayer[];
}

export interface ResolvedAttendanceEffectiveLayer {
  checkInAt: string | null;
  checkOutAt: string | null;
  checkInLocationId: string | null;
  checkOutLocationId: string | null;
  branchId: string | null;
  branchCode: string | null;
  branchName: string | null;
  attendanceBranchName: string | null;
  schedule: ResolvedScheduleLayer | null;
  status: string | null;
  punchCompleteness: AttendancePunchCompleteness;
  sessions: ResolvedAttendanceSessionLayer[];
  hasApprovedOverlay: boolean;
  hasApprovedLeave: boolean;
  leaveRequestId: string | null;
  leaveTypeName: string | null;
  leaveIsPaid: boolean | null;
  latePenaltyWaived: boolean;
  earlyLeavePenaltyWaived: boolean;
  overtimeApprovedMinutes: number;
  missingPunchPenaltyOverride: number | null;
  manualLatePenaltyOverride: number | null;
  manualRewardOverride: number | null;
  isWrongShift: boolean;
  isForgotCheckout: boolean;
  wrongShiftMinutes: number | null;
  statusFlags: AttendanceStatusFlag[];
}

export interface ResolvedAttendanceDay {
  employeeId: string;
  workDate: string; // YYYY-MM-DD
  actual: ResolvedAttendanceActualLayer;
  effective: ResolvedAttendanceEffectiveLayer;
  appliedSources: EffectiveAppliedSource[];
  hasPendingRequest: boolean;
  pendingRequestIds: string[];
}

export interface ResolveAttendanceBatchInput {
  employeeIds: string[];
  startDate: Date | string;
  endDate: Date | string;
  timezone?: string;
  now?: Date;
  respectGeneratedRosterMonth?: boolean;
}

export interface ResolveAttendanceKeyInput {
  employeeId: string;
  workDate: Date | string;
}

export interface BranchInfoRef {
  id: string;
  code: string | null;
  name: string;
}

export interface LocationInfoRef {
  id: string;
  branchId: string;
  branch: BranchInfoRef;
}

export interface WorkScheduleInfoRef {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  secondStartTime: string | null;
  secondEndTime: string | null;
}

export interface ManualScheduleTimesLike {
  startTime: string;
  endTime: string;
  secondStartTime?: string | null;
  secondEndTime?: string | null;
}

export interface ResolverAttendanceSessionInput {
  id: string;
  sequence: number;
  checkInAt: Date | string;
  checkOutAt: Date | string | null;
  checkInLocationId?: string | null;
  checkOutLocationId?: string | null;
  source?: AttendanceSessionSourceType | string | null;
  editedById?: string | null;
  editedAt?: Date | string | null;
}

export interface ResolverAttendanceRecordInput {
  id: string;
  employeeId: string;
  workDate: Date | string;
  checkInAt?: Date | string | null;
  checkOutAt?: Date | string | null;
  checkInLocationId?: string | null;
  checkOutLocationId?: string | null;
  status?: string | null;
  approvalStatus?: 'APPROVED' | 'PENDING' | 'REJECTED' | string | null;
  exceptionType?: string | null;
  approvalUpdate?: unknown;
  manualWorkScheduleId?: string | null;
  manualWorkScheduleName?: string | null;
  latePenaltyWaived?: boolean;
  approvalReviewedAt?: Date | string | null;
  deviceInfo?: unknown;
  sessions?: ResolverAttendanceSessionInput[];
}

export interface ResolverCorrectionRequestInput {
  id: string;
  employeeId: string;
  workDate: Date | string;
  requestType: string;
  status: string;
  workScheduleId?: string | null;
  workSchedule?: WorkScheduleInfoRef | null;
  branchId?: string | null;
  branch?: BranchInfoRef | null;
  branchLocationId?: string | null;
  branchLocation?: LocationInfoRef | null;
  secondBranchId?: string | null;
  secondBranch?: BranchInfoRef | null;
  secondBranchLocationId?: string | null;
  secondBranchLocation?: LocationInfoRef | null;
  proposedCheckIn?: Date | string | null;
  proposedCheckOut?: Date | string | null;
  proposedCheckIn2?: Date | string | null;
  proposedCheckOut2?: Date | string | null;
  overtimeMinutes?: number | null;
  overtimeApprovedMinutes?: number | null;
  reviewedAt?: Date | string | null;
  updatedAt?: Date | string | null;
  createdAt?: Date | string | null;
}

export interface ResolverExceptionRequestInput {
  id: string;
  employeeId: string;
  targetEmployeeId?: string | null;
  workDate: Date | string;
  action?: string | null;
  exceptionType: string;
  isManualAttendance?: boolean;
  appliesTo?: string | null;
  status: string;
  workScheduleId?: string | null;
  workScheduleName?: string | null;
  workSchedule?: WorkScheduleInfoRef | null;
  workScheduleBranchIds?: string[] | null;
  manualScheduleTimes?: unknown;
  branchLocationId?: string | null;
  branchLocation?: LocationInfoRef | null;
  proposedCheckIn?: Date | string | null;
  proposedCheckOut?: Date | string | null;
  proposedCheckIn2?: Date | string | null;
  proposedCheckOut2?: Date | string | null;
  overtimeMinutes?: number | null;
  overtimeApprovedMinutes?: number | null;
  missingPunchPenalty?: number | null;
  reviewedAt?: Date | string | null;
  updatedAt?: Date | string | null;
  createdAt?: Date | string | null;
}

export interface ResolverLeaveRequestInput {
  id: string;
  employeeId: string;
  status: string;
  startDate: Date | string;
  endDate: Date | string;
  leaveType?: { name: string; isPaid?: boolean | null } | null;
  updatedAt?: Date | string | null;
}

export interface ResolverDailyScheduleInput {
  employeeId: string;
  workDate: Date | string;
  scheduleName: string;
  workSchedule: WorkScheduleInfoRef;
  segments?: Array<{
    startTime: string;
    endTime: string;
    branchId?: string | null;
    branch?: BranchInfoRef | null;
  }>;
}

export interface ResolverScheduleOverrideInput {
  employeeId: string;
  workDate: Date | string;
  workSchedule: WorkScheduleInfoRef;
}

export interface ResolverScheduleAssignmentInput {
  employeeId: string;
  effectiveFrom: Date | string;
  effectiveTo: Date | string | null;
  weekdays: number[];
  workSchedule: WorkScheduleInfoRef;
}

interface LegacyApprovalItemShape {
  type?: string;
  decision?: string;
  fromCorrectionId?: string | null;
  source?: string | null;
  proposedCheckIn?: string | null;
  proposedCheckOut?: string | null;
  proposedCheckIn2?: string | null;
  proposedCheckOut2?: string | null;
  workScheduleId?: string | null;
  workScheduleName?: string | null;
  workScheduleBranchIds?: string[] | null;
  branchLocationId?: string | null;
  targetEmployeeId?: string | null;
  overtimeMinutes?: number | null;
  overtimeApprovedMinutes?: number | null;
  missingPunchPenalty?: number | null;
  manualLatePenalty?: number | null;
  manualScheduleTimes?: ManualScheduleTimesLike | null;
}

interface LegacyApprovalUpdateShape {
  items?: LegacyApprovalItemShape[];
  appliesTo?: string | null;
  workScheduleId?: string | null;
  workScheduleBranchIds?: string[] | null;
  branchLocationId?: string | null;
  targetEmployeeId?: string | null;
  proposedCheckIn?: string | null;
  proposedCheckOut?: string | null;
  proposedCheckIn2?: string | null;
  proposedCheckOut2?: string | null;
  overtimeMinutes?: number | null;
  manualScheduleTimes?: ManualScheduleTimesLike | null;
  manualLatePenalty?: number | null;
  manualReward?: number | null;
  latePenaltyWaived?: boolean;
  earlyLeavePenaltyWaived?: boolean;
}

const PUNCH_TIME_OVERLAY_TYPES = new Set([
  'MISSED_PUNCH',
  'MANUAL_ATTENDANCE',
  'SCHEDULE_CHANGE',
  'OVERTIME',
  'GPS_UNAVAILABLE',
  'GPS_PERMISSION_DENIED',
  'OUTSIDE_GEOFENCE',
  'CAMERA_PERMISSION_DENIED',
  'FACE_UNRECOGNIZED',
  'OTHER',
]);

const REQUEST_TYPE_LABELS: Record<string, string> = {
  MISSED_PUNCH: 'Bù công',
  LATE_ARRIVAL: 'Xin đi muộn',
  EARLY_LEAVE: 'Xin về sớm',
  OVERTIME: 'Làm thêm giờ',
  SCHEDULE_CHANGE: 'Đổi ca',
  WRONG_SCHEDULE: 'Đổi ca',
  MANUAL_ATTENDANCE: 'Chấm công thủ công',
  GPS_UNAVAILABLE: 'Lỗi GPS',
  GPS_PERMISSION_DENIED: 'Chưa cấp quyền GPS',
  OUTSIDE_GEOFENCE: 'Ngoài điểm chấm công',
  CAMERA_PERMISSION_DENIED: 'Không cấp quyền camera',
  FACE_UNRECOGNIZED: 'Lỗi nhận diện khuôn mặt',
  OTHER: 'Sự cố chấm công khác',
  LEAVE: 'Nghỉ phép',
};

function labelForRequestType(requestType: string, customLeaveName?: string | null): string {
  if (requestType === 'LEAVE' && customLeaveName) {
    return `Nghỉ phép (${customLeaveName})`;
  }
  return REQUEST_TYPE_LABELS[requestType] ?? requestType;
}

function normalizeIsoDate(value: Date | string): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
    return new Date(trimmed).toISOString().slice(0, 10);
  }
  return value.toISOString().slice(0, 10);
}

function toIsoTimestamp(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toTimestampMs(value: Date | string | null | undefined): number {
  if (!value) return 0;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function asObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseManualScheduleTimes(value: unknown): ManualScheduleTimesLike | null {
  const obj = asObject(value);
  if (!obj) return null;
  const startTime = typeof obj.startTime === 'string' ? obj.startTime.trim() : '';
  const endTime = typeof obj.endTime === 'string' ? obj.endTime.trim() : '';
  if (!startTime || !endTime) return null;
  const secondStartTime =
    typeof obj.secondStartTime === 'string' && obj.secondStartTime.trim()
      ? obj.secondStartTime.trim()
      : null;
  const secondEndTime =
    typeof obj.secondEndTime === 'string' && obj.secondEndTime.trim()
      ? obj.secondEndTime.trim()
      : null;
  return { startTime, endTime, secondStartTime, secondEndTime };
}

function normalizeSessionSource(value: unknown): AttendanceSessionSourceType {
  if (value === 'ADMIN_EDIT' || value === 'LEGACY' || value === 'ACTUAL_PUNCH') {
    return value;
  }
  return 'ACTUAL_PUNCH';
}

function finiteNonNegative(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function computePunchCompleteness(
  sessions: readonly ResolvedAttendanceSessionLayer[],
): AttendancePunchCompleteness {
  const withIn = sessions.filter((s) => Boolean(s.checkInAt));
  if (withIn.length === 0) return 'NONE';
  if (withIn.every((s) => Boolean(s.checkOutAt))) return 'COMPLETE';
  return 'PARTIAL';
}

function buildBranchNamesFromSessions(
  sessions: readonly ResolvedAttendanceSessionLayer[],
  fallbackBranchNames?: string[],
): string | null {
  const names = [
    ...new Set(
      sessions
        .flatMap((s) => [s.checkInBranchName, s.checkOutBranchName])
        .filter((name): name is string => Boolean(name)),
    ),
  ];
  if (names.length > 0) return names.join(', ');
  if (fallbackBranchNames?.length) {
    return [...new Set(fallbackBranchNames.filter(Boolean))].join(', ') || null;
  }
  return null;
}

function pickPrimaryBranchFromSessions(sessions: readonly ResolvedAttendanceSessionLayer[]): {
  branchId: string | null;
  branchCode: string | null;
  branchName: string | null;
} {
  for (const s of sessions) {
    if (s.checkInBranchId || s.checkInBranchName) {
      return {
        branchId: s.checkInBranchId ?? null,
        branchCode: s.checkInBranchCode ?? null,
        branchName: s.checkInBranchName ?? null,
      };
    }
    if (s.checkOutBranchId || s.checkOutBranchName) {
      return {
        branchId: s.checkOutBranchId ?? null,
        branchCode: s.checkOutBranchCode ?? null,
        branchName: s.checkOutBranchName ?? null,
      };
    }
  }
  return { branchId: null, branchCode: null, branchName: null };
}

function isLegacyUnapprovedSession(
  attendance: ResolverAttendanceRecordInput | undefined,
  session: ResolverAttendanceSessionInput,
): boolean {
  if (!attendance) return false;
  if (attendance.approvalStatus !== 'PENDING' && attendance.approvalStatus !== 'REJECTED') {
    return false;
  }
  const deviceInfo = asObject(attendance.deviceInfo);
  if (deviceInfo?.manualAttendance === true) return true;
  return session.source !== 'ACTUAL_PUNCH' && session.source !== 'ADMIN_EDIT';
}

interface NormalizedApprovedOverlay {
  kind: EffectiveAppliedSourceKind;
  requestId: string;
  requestType: string;
  reviewedAt: string | null;
  sortMs: number;
  appliesTo: 'CHECK_IN' | 'CHECK_OUT' | null;
  workSchedule: WorkScheduleInfoRef | null;
  manualScheduleTimes: ManualScheduleTimesLike | null;
  branch1: BranchInfoRef | null;
  branchLocation1: LocationInfoRef | null;
  branch2: BranchInfoRef | null;
  branchLocation2: LocationInfoRef | null;
  scheduleBranches: BranchInfoRef[];
  proposedCheckIn: string | null;
  proposedCheckOut: string | null;
  proposedCheckIn2: string | null;
  proposedCheckOut2: string | null;
  overtimeApprovedMinutes: number | null;
  missingPunchPenalty: number | null;
  waivesLatePenalty: boolean;
  waivesEarlyLeavePenalty: boolean;
  hasPunchProposal: boolean;
}

export interface ResolveDayPureInput {
  employeeId: string;
  workDate: Date | string;
  timezone?: string;
  now?: Date;
  respectGeneratedRosterMonth?: boolean;
  rosterMonthExists?: boolean;
  attendance?: ResolverAttendanceRecordInput;
  correctionRequests?: ResolverCorrectionRequestInput[];
  exceptionRequests?: ResolverExceptionRequestInput[];
  leaveRequests?: ResolverLeaveRequestInput[];
  dailySchedule?: ResolverDailyScheduleInput;
  scheduleOverride?: ResolverScheduleOverrideInput;
  scheduleAssignments?: ResolverScheduleAssignmentInput[];
  locationById?: Map<string, LocationInfoRef>;
  branchById?: Map<string, BranchInfoRef>;
  scheduleById?: Map<string, WorkScheduleInfoRef>;
  pendingRequestIds?: string[];
}

/**
 * Pure, deterministic single-day resolver separating `actual` (real punches + Admin edits)
 * from `effective` (overlay of APPROVED requests across 4 independent domains).
 */
export function resolveAttendanceDayFromInputs(input: ResolveDayPureInput): ResolvedAttendanceDay {
  const dateIso = normalizeIsoDate(input.workDate);
  const workDateDb = workDateFromIsoDate(dateIso);
  const timezone = resolveSafeTimezone(input.timezone ?? DEFAULT_COMPANY_TIMEZONE);
  const now = input.now ?? new Date();
  const locationById = input.locationById ?? new Map<string, LocationInfoRef>();
  const branchById = input.branchById ?? new Map<string, BranchInfoRef>();
  const scheduleById = input.scheduleById ?? new Map<string, WorkScheduleInfoRef>();
  const attendance = input.attendance;

  const lookupLocation = (id?: string | null): LocationInfoRef | null =>
    id ? (locationById.get(id) ?? null) : null;
  const lookupBranch = (id?: string | null): BranchInfoRef | null =>
    id ? (branchById.get(id) ?? null) : null;
  const lookupSchedule = (id?: string | null): WorkScheduleInfoRef | null =>
    id ? (scheduleById.get(id) ?? null) : null;

  // ---------------------------------------------------------------------------
  // 1. Build ACTUAL layer (strictly real punches + Admin edits; never polluted
  //    by PENDING / REJECTED / NEEDS_MORE_INFO / WITHDRAWN or APPROVED requests)
  // ---------------------------------------------------------------------------
  const candidateActualSessions: ResolverAttendanceSessionInput[] =
    attendance?.sessions && attendance.sessions.length > 0
      ? [...attendance.sessions].sort((a, b) => a.sequence - b.sequence)
      : attendance?.checkInAt
        ? [
            {
              id: `${attendance.id}:fallback-1`,
              sequence: 1,
              checkInAt: attendance.checkInAt,
              checkOutAt: attendance.checkOutAt ?? null,
              checkInLocationId: attendance.checkInLocationId ?? null,
              checkOutLocationId: attendance.checkOutLocationId ?? null,
              source: 'LEGACY',
            },
          ]
        : [];
  const rawActualSessions = candidateActualSessions.filter(
    (session) => !isLegacyUnapprovedSession(attendance, session),
  );
  const skipLegacyUnapprovedManual =
    candidateActualSessions.length > 0 && rawActualSessions.length === 0;

  const actualSessions: ResolvedAttendanceSessionLayer[] = rawActualSessions.map((s) => {
    const inLoc = lookupLocation(s.checkInLocationId);
    const outLoc = lookupLocation(s.checkOutLocationId);
    const branchNames = [
      ...new Set(
        [inLoc?.branch?.name, outLoc?.branch?.name].filter((n): n is string => Boolean(n)),
      ),
    ];
    return {
      id: s.id ?? null,
      sequence: s.sequence,
      checkInAt: toIsoTimestamp(s.checkInAt),
      checkOutAt: toIsoTimestamp(s.checkOutAt),
      checkInLocationId: s.checkInLocationId ?? null,
      checkOutLocationId: s.checkOutLocationId ?? null,
      checkInBranchId: inLoc?.branch.id ?? null,
      checkInBranchCode: inLoc?.branch.code ?? null,
      checkInBranchName: inLoc?.branch.name ?? null,
      checkOutBranchId: outLoc?.branch.id ?? null,
      checkOutBranchCode: outLoc?.branch.code ?? null,
      checkOutBranchName: outLoc?.branch.name ?? null,
      attendanceBranchName: branchNames.join(', ') || null,
      source: normalizeSessionSource(s.source),
      editedById: s.editedById ?? null,
      editedAt: toIsoTimestamp(s.editedAt),
      checkInOverriddenByRequestId: null,
      checkOutOverriddenByRequestId: null,
    };
  });

  const actualFirst = actualSessions[0] ?? null;
  const actualLatestOut = [...actualSessions].reverse().find((s) => Boolean(s.checkOutAt)) ?? null;
  const actualPrimaryBranch = pickPrimaryBranchFromSessions(actualSessions);

  // Baseline schedule for actual layer:
  // Fix L910-930: ONLY read Attendance.manualScheduleTimes / manualWorkScheduleId when
  // attendance.approvalStatus === 'APPROVED' (never from PENDING/REJECTED legacy rows).
  const approvalUpdate = asObject(attendance?.approvalUpdate) as LegacyApprovalUpdateShape | null;
  const isAttendanceApproved = attendance?.approvalStatus === 'APPROVED';

  let actualSchedule: ResolvedScheduleLayer | null = null;
  const adminManualTimes = isAttendanceApproved
    ? parseManualScheduleTimes(approvalUpdate?.manualScheduleTimes)
    : null;
  if (adminManualTimes) {
    actualSchedule = {
      id: 'manual',
      name: 'Thủ công',
      startTime: adminManualTimes.startTime,
      endTime: adminManualTimes.endTime,
      secondStartTime: adminManualTimes.secondStartTime ?? null,
      secondEndTime: adminManualTimes.secondEndTime ?? null,
      source: 'MANUAL_TIMES',
    };
  } else if (isAttendanceApproved && attendance?.manualWorkScheduleId) {
    const manualSched = lookupSchedule(attendance.manualWorkScheduleId);
    if (manualSched) {
      actualSchedule = {
        id: manualSched.id,
        name: attendance.manualWorkScheduleName ?? manualSched.name,
        startTime: manualSched.startTime,
        endTime: manualSched.endTime,
        secondStartTime: manualSched.secondStartTime ?? null,
        secondEndTime: manualSched.secondEndTime ?? null,
        source: 'MANUAL_SCHEDULE',
      };
    }
  }

  if (!actualSchedule && input.dailySchedule) {
    const segs = input.dailySchedule.segments ?? [];
    const segBranchIds = segs
      .map((seg) => seg.branch?.id ?? seg.branchId ?? null)
      .filter((id): id is string => Boolean(id));
    const segBranchNames = segs
      .map((seg) => seg.branch?.name ?? (seg.branchId ? lookupBranch(seg.branchId)?.name : null))
      .filter((n): n is string => Boolean(n));
    actualSchedule = {
      id: input.dailySchedule.workSchedule.id,
      name: input.dailySchedule.scheduleName,
      startTime: segs[0]?.startTime ?? input.dailySchedule.workSchedule.startTime,
      endTime: segs[0]?.endTime ?? input.dailySchedule.workSchedule.endTime,
      secondStartTime: segs[1]?.startTime ?? null,
      secondEndTime: segs[1]?.endTime ?? null,
      source: 'ROSTER',
      ...(segBranchIds.length ? { branchIds: segBranchIds } : {}),
      ...(segBranchNames.length ? { branchNames: segBranchNames } : {}),
    };
  }

  if (!actualSchedule && input.scheduleOverride) {
    const ov = input.scheduleOverride.workSchedule;
    actualSchedule = {
      id: ov.id,
      name: ov.name,
      startTime: ov.startTime,
      endTime: ov.endTime,
      secondStartTime: ov.secondStartTime ?? null,
      secondEndTime: ov.secondEndTime ?? null,
      source: 'OVERRIDE',
    };
  }

  if (!actualSchedule && !(input.respectGeneratedRosterMonth && input.rosterMonthExists)) {
    const dow = workDateDb.getUTCDay();
    const matchedAssignment = (input.scheduleAssignments ?? []).find((a) => {
      const fromIso = normalizeIsoDate(a.effectiveFrom);
      const toIso = a.effectiveTo ? normalizeIsoDate(a.effectiveTo) : null;
      const weekdays = a.weekdays ?? [];
      return (
        fromIso <= dateIso &&
        (toIso === null || toIso >= dateIso) &&
        (weekdays.length === 0 || weekdays.includes(dow))
      );
    });
    if (matchedAssignment) {
      const ws = matchedAssignment.workSchedule;
      actualSchedule = {
        id: ws.id,
        name: ws.name,
        startTime: ws.startTime,
        endTime: ws.endTime,
        secondStartTime: ws.secondStartTime ?? null,
        secondEndTime: ws.secondEndTime ?? null,
        source: 'ASSIGNMENT',
      };
    }
  }

  const actual: ResolvedAttendanceActualLayer = {
    attendanceId: attendance?.id ?? null,
    checkInAt: actualFirst?.checkInAt ?? null,
    checkOutAt: actualLatestOut?.checkOutAt ?? null,
    checkInLocationId: actualFirst?.checkInLocationId ?? null,
    checkOutLocationId: actualLatestOut?.checkOutLocationId ?? null,
    branchId: actualPrimaryBranch.branchId,
    branchCode: actualPrimaryBranch.branchCode,
    branchName: actualPrimaryBranch.branchName,
    attendanceBranchName: buildBranchNamesFromSessions(actualSessions),
    schedule: actualSchedule,
    status: skipLegacyUnapprovedManual ? null : (attendance?.status ?? null),
    hasAdminEdit: actualSessions.some((s) => s.source === 'ADMIN_EDIT'),
    punchCompleteness: computePunchCompleteness(actualSessions),
    sessions: actualSessions,
  };

  // ---------------------------------------------------------------------------
  // 2. Collect strictly APPROVED overlay candidates (100% ignore non-APPROVED!)
  // ---------------------------------------------------------------------------
  const overlays: NormalizedApprovedOverlay[] = [];

  for (const corr of input.correctionRequests ?? []) {
    if (corr.status !== 'APPROVED') continue;
    const reqType = corr.requestType || 'MISSED_PUNCH';
    const loc1 = corr.branchLocation ?? lookupLocation(corr.branchLocationId);
    const loc2 = corr.secondBranchLocation ?? lookupLocation(corr.secondBranchLocationId);
    const b1 = corr.branch ?? loc1?.branch ?? lookupBranch(corr.branchId);
    const b2 = corr.secondBranch ?? loc2?.branch ?? lookupBranch(corr.secondBranchId);
    const ws = corr.workSchedule ?? lookupSchedule(corr.workScheduleId);
    const proposedCheckIn = toIsoTimestamp(corr.proposedCheckIn);
    const proposedCheckOut = toIsoTimestamp(corr.proposedCheckOut);
    const proposedCheckIn2 = toIsoTimestamp(corr.proposedCheckIn2);
    const proposedCheckOut2 = toIsoTimestamp(corr.proposedCheckOut2);

    const canOverridePunch =
      PUNCH_TIME_OVERLAY_TYPES.has(reqType) &&
      Boolean(proposedCheckIn || proposedCheckOut || proposedCheckIn2 || proposedCheckOut2);

    const scheduleBranches: BranchInfoRef[] = [];
    if (b1) scheduleBranches.push(b1);
    if (b2) scheduleBranches.push(b2);

    overlays.push({
      kind: 'CORRECTION',
      requestId: corr.id,
      requestType: reqType,
      reviewedAt: toIsoTimestamp(corr.reviewedAt),
      sortMs:
        toTimestampMs(corr.reviewedAt) ||
        toTimestampMs(corr.updatedAt) ||
        toTimestampMs(corr.createdAt),
      appliesTo: null,
      workSchedule: ws,
      manualScheduleTimes: null,
      branch1: b1,
      branchLocation1: loc1,
      branch2: b2,
      branchLocation2: loc2,
      scheduleBranches,
      proposedCheckIn,
      proposedCheckOut,
      proposedCheckIn2,
      proposedCheckOut2,
      overtimeApprovedMinutes:
        reqType === 'OVERTIME'
          ? Math.max(0, Number(corr.overtimeApprovedMinutes ?? corr.overtimeMinutes ?? 0))
          : null,
      missingPunchPenalty: null,
      waivesLatePenalty: reqType === 'LATE_ARRIVAL',
      waivesEarlyLeavePenalty: reqType === 'EARLY_LEAVE',
      hasPunchProposal: canOverridePunch,
    });
  }

  for (const exc of input.exceptionRequests ?? []) {
    if (exc.status !== 'APPROVED') continue;
    // Handle FACE_UNRECOGNIZED reassignment: only applies to targetEmployeeId when reassigned
    const isReassignedFace =
      exc.exceptionType === 'FACE_UNRECOGNIZED' &&
      Boolean(exc.targetEmployeeId) &&
      exc.targetEmployeeId !== exc.employeeId;
    if (isReassignedFace && exc.targetEmployeeId !== input.employeeId) {
      continue;
    }
    if (!isReassignedFace && exc.employeeId !== input.employeeId) {
      continue;
    }

    const reqType = exc.isManualAttendance ? 'MANUAL_ATTENDANCE' : exc.exceptionType;
    const loc1 = exc.branchLocation ?? lookupLocation(exc.branchLocationId);
    const b1 = loc1?.branch ?? null;
    const manualTimes = parseManualScheduleTimes(exc.manualScheduleTimes);
    const ws = manualTimes ? null : (exc.workSchedule ?? lookupSchedule(exc.workScheduleId));
    const scheduleBranches = (exc.workScheduleBranchIds ?? [])
      .map((id) => lookupBranch(id))
      .filter((b): b is BranchInfoRef => Boolean(b));
    if (scheduleBranches.length === 0 && b1) {
      scheduleBranches.push(b1);
    }

    const proposedCheckIn = toIsoTimestamp(exc.proposedCheckIn);
    const proposedCheckOut = toIsoTimestamp(exc.proposedCheckOut);
    const proposedCheckIn2 = toIsoTimestamp(exc.proposedCheckIn2);
    const proposedCheckOut2 = toIsoTimestamp(exc.proposedCheckOut2);
    const canOverridePunch =
      (exc.isManualAttendance || PUNCH_TIME_OVERLAY_TYPES.has(exc.exceptionType)) &&
      Boolean(proposedCheckIn || proposedCheckOut || proposedCheckIn2 || proposedCheckOut2);

    overlays.push({
      kind: 'EXCEPTION',
      requestId: exc.id,
      requestType: reqType,
      reviewedAt: toIsoTimestamp(exc.reviewedAt),
      sortMs:
        toTimestampMs(exc.reviewedAt) ||
        toTimestampMs(exc.updatedAt) ||
        toTimestampMs(exc.createdAt),
      appliesTo:
        exc.appliesTo === 'CHECK_IN' || exc.appliesTo === 'CHECK_OUT' ? exc.appliesTo : null,
      workSchedule: ws,
      manualScheduleTimes: manualTimes,
      branch1: b1,
      branchLocation1: loc1,
      branch2: null,
      branchLocation2: null,
      scheduleBranches,
      proposedCheckIn,
      proposedCheckOut,
      proposedCheckIn2,
      proposedCheckOut2,
      overtimeApprovedMinutes:
        exc.exceptionType === 'OVERTIME'
          ? Math.max(0, Number(exc.overtimeApprovedMinutes ?? exc.overtimeMinutes ?? 0))
          : null,
      missingPunchPenalty: finiteNonNegative(exc.missingPunchPenalty),
      waivesLatePenalty: exc.exceptionType === 'LATE_ARRIVAL',
      waivesEarlyLeavePenalty: exc.exceptionType === 'EARLY_LEAVE',
      hasPunchProposal: canOverridePunch,
    });
  }

  // Backward compatibility: legacy APPROVED items stored directly in Attendance.approvalUpdate
  // (only items that do NOT shadow an AttendanceCorrectionRequest, avoiding double-counting!)
  if (attendance && isAttendanceApproved && approvalUpdate && Array.isArray(approvalUpdate.items)) {
    const legacyApprovedItems = approvalUpdate.items.filter(
      (item) =>
        item &&
        item.decision === 'APPROVED' &&
        !item.fromCorrectionId &&
        item.source !== 'CORRECTION',
    );
    const reviewedAtIso = toIsoTimestamp(attendance.approvalReviewedAt);
    const sortMs = toTimestampMs(attendance.approvalReviewedAt);

    for (const [idx, item] of legacyApprovedItems.entries()) {
      const itemType = item.type ?? attendance.exceptionType ?? 'OTHER';
      const loc1 = lookupLocation(item.branchLocationId ?? approvalUpdate.branchLocationId);
      const b1 = loc1?.branch ?? null;
      const manualTimes = parseManualScheduleTimes(item.manualScheduleTimes);
      const ws = manualTimes ? null : lookupSchedule(item.workScheduleId);
      const scheduleBranches = (item.workScheduleBranchIds ?? [])
        .map((id) => lookupBranch(id))
        .filter((b): b is BranchInfoRef => Boolean(b));
      const proposedCheckIn = toIsoTimestamp(item.proposedCheckIn);
      const proposedCheckOut = toIsoTimestamp(item.proposedCheckOut);
      const proposedCheckIn2 = toIsoTimestamp(item.proposedCheckIn2);
      const proposedCheckOut2 = toIsoTimestamp(item.proposedCheckOut2);
      const canOverridePunch =
        PUNCH_TIME_OVERLAY_TYPES.has(itemType) &&
        Boolean(proposedCheckIn || proposedCheckOut || proposedCheckIn2 || proposedCheckOut2);

      overlays.push({
        kind: 'LEGACY_ATTENDANCE_APPROVAL',
        requestId: `${attendance.id}:legacy:${idx}`,
        requestType: itemType,
        reviewedAt: reviewedAtIso,
        sortMs,
        appliesTo:
          approvalUpdate.appliesTo === 'CHECK_IN' || approvalUpdate.appliesTo === 'CHECK_OUT'
            ? approvalUpdate.appliesTo
            : null,
        workSchedule: ws,
        manualScheduleTimes: manualTimes,
        branch1: b1,
        branchLocation1: loc1,
        branch2: null,
        branchLocation2: null,
        scheduleBranches,
        proposedCheckIn,
        proposedCheckOut,
        proposedCheckIn2,
        proposedCheckOut2,
        overtimeApprovedMinutes:
          itemType === 'OVERTIME'
            ? Math.max(0, Number(item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? 0))
            : null,
        missingPunchPenalty: finiteNonNegative(item.missingPunchPenalty),
        waivesLatePenalty: itemType === 'LATE_ARRIVAL',
        waivesEarlyLeavePenalty: itemType === 'EARLY_LEAVE',
        hasPunchProposal: canOverridePunch,
      });
    }
  }

  // Sort ascending by reviewedAt so later approvals win cleanly within the same domain/slot
  overlays.sort((a, b) => a.sortMs - b.sortMs);

  const appliedSources: EffectiveAppliedSource[] = [];
  const addAppliedSource = (entry: EffectiveAppliedSource) => {
    const exists = appliedSources.some(
      (s) =>
        s.source === entry.source && s.domain === entry.domain && s.requestId === entry.requestId,
    );
    if (!exists) appliedSources.push(entry);
  };

  // Clone actual sessions & schedule as starting point for effective layer
  const effectiveSessions: ResolvedAttendanceSessionLayer[] = actualSessions.map((s) => ({ ...s }));
  let effectiveSchedule: ResolvedScheduleLayer | null = actualSchedule
    ? { ...actualSchedule }
    : null;
  let effectiveBranchOverride: BranchInfoRef | null = null;
  let effectiveBranchNamesOverride: string[] | null = null;

  // ---------------------------------------------------------------------------
  // Domain 1: LEAVE (APPROVED LeaveRequest)
  // ---------------------------------------------------------------------------
  const approvedLeave = (input.leaveRequests ?? []).find((lr) => {
    if (lr.status !== 'APPROVED') return false;
    const startIso = normalizeIsoDate(lr.startDate);
    const endIso = normalizeIsoDate(lr.endDate);
    return startIso <= dateIso && endIso >= dateIso;
  });

  const hasApprovedLeave = Boolean(approvedLeave);
  const leaveRequestId = approvedLeave?.id ?? null;
  const leaveTypeName = approvedLeave?.leaveType?.name ?? null;
  const leaveIsPaid = approvedLeave
    ? typeof approvedLeave.leaveType?.isPaid === 'boolean'
      ? approvedLeave.leaveType.isPaid
      : !/không lương|khong luong|unpaid/i.test(approvedLeave.leaveType?.name ?? '')
    : null;

  if (approvedLeave) {
    addAppliedSource({
      source: 'LEAVE',
      domain: 'LEAVE',
      requestId: approvedLeave.id,
      requestType: 'LEAVE',
      reviewedAt: toIsoTimestamp(approvedLeave.updatedAt),
      label: labelForRequestType('LEAVE', leaveTypeName),
    });
  }

  // ---------------------------------------------------------------------------
  // Domain 3 (before Domain 2 branch application on sessions, or interleaved):
  // PUNCH_TIME — Slot-level overlay (preserves untouched slots, overrides even ADMIN_EDIT)
  // ---------------------------------------------------------------------------
  const ensureSession = (
    sequence: 1 | 2,
    fallbackIn: string | null,
    loc: LocationInfoRef | null,
    branch: BranchInfoRef | null,
  ): ResolvedAttendanceSessionLayer | null => {
    let existing = effectiveSessions.find((s) => s.sequence === sequence);
    if (existing) return existing;
    if (!fallbackIn) return null;
    const resolvedBranch = loc?.branch ?? branch ?? null;
    existing = {
      id: null,
      sequence,
      checkInAt: fallbackIn,
      checkOutAt: null,
      checkInLocationId: loc?.id ?? null,
      checkOutLocationId: null,
      checkInBranchId: resolvedBranch?.id ?? null,
      checkInBranchCode: resolvedBranch?.code ?? null,
      checkInBranchName: resolvedBranch?.name ?? null,
      checkOutBranchId: null,
      checkOutBranchCode: null,
      checkOutBranchName: null,
      attendanceBranchName: resolvedBranch?.name ?? null,
      source: 'APPROVED_OVERLAY',
      editedById: null,
      editedAt: null,
      checkInOverriddenByRequestId: null,
      checkOutOverriddenByRequestId: null,
    };
    effectiveSessions.push(existing);
    effectiveSessions.sort((a, b) => a.sequence - b.sequence);
    return existing;
  };

  for (const ov of overlays) {
    if (!ov.hasPunchProposal) continue;
    let mutated = false;

    if (ov.proposedCheckIn || ov.proposedCheckOut) {
      const s1 = ensureSession(1, ov.proposedCheckIn, ov.branchLocation1, ov.branch1);
      if (s1) {
        if (ov.proposedCheckIn) {
          s1.checkInAt = ov.proposedCheckIn;
          s1.checkInOverriddenByRequestId = ov.requestId;
          mutated = true;
        }
        if (ov.proposedCheckOut) {
          s1.checkOutAt = ov.proposedCheckOut;
          s1.checkOutOverriddenByRequestId = ov.requestId;
          mutated = true;
        }
      }
    }

    if (ov.proposedCheckIn2 || ov.proposedCheckOut2) {
      const s2 = ensureSession(
        2,
        ov.proposedCheckIn2,
        ov.branchLocation2 ?? ov.branchLocation1,
        ov.branch2 ?? ov.branch1,
      );
      if (s2) {
        if (ov.proposedCheckIn2) {
          s2.checkInAt = ov.proposedCheckIn2;
          s2.checkInOverriddenByRequestId = ov.requestId;
          mutated = true;
        }
        if (ov.proposedCheckOut2) {
          s2.checkOutAt = ov.proposedCheckOut2;
          s2.checkOutOverriddenByRequestId = ov.requestId;
          mutated = true;
        }
      }
    }

    if (mutated) {
      addAppliedSource({
        source: ov.kind,
        domain: 'PUNCH_TIME',
        requestId: ov.requestId,
        requestType: ov.requestType,
        reviewedAt: ov.reviewedAt,
        label: labelForRequestType(ov.requestType),
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Domain 2: SCHEDULE_BRANCH — Effective schedule & branch/location overlay
  // ---------------------------------------------------------------------------
  const applyBranchToSession = (
    session: ResolvedAttendanceSessionLayer,
    loc: LocationInfoRef | null,
    branch: BranchInfoRef | null,
    appliesTo: 'CHECK_IN' | 'CHECK_OUT' | null,
  ) => {
    const resolvedBranch = loc?.branch ?? branch ?? null;
    if (!resolvedBranch && !loc) return;
    if (!appliesTo || appliesTo === 'CHECK_IN') {
      if (loc) session.checkInLocationId = loc.id;
      if (resolvedBranch) {
        session.checkInBranchId = resolvedBranch.id;
        session.checkInBranchCode = resolvedBranch.code;
        session.checkInBranchName = resolvedBranch.name;
      }
    }
    if (!appliesTo || appliesTo === 'CHECK_OUT') {
      if (session.checkOutAt || appliesTo === 'CHECK_OUT') {
        if (loc) session.checkOutLocationId = loc.id;
        if (resolvedBranch) {
          session.checkOutBranchId = resolvedBranch.id;
          session.checkOutBranchCode = resolvedBranch.code;
          session.checkOutBranchName = resolvedBranch.name;
        }
      }
    }
    session.attendanceBranchName =
      [
        ...new Set(
          [session.checkInBranchName, session.checkOutBranchName].filter((n): n is string =>
            Boolean(n),
          ),
        ),
      ].join(', ') || null;
  };

  for (const ov of overlays) {
    let appliedScheduleOrBranch = false;

    if (ov.manualScheduleTimes) {
      effectiveSchedule = {
        id: 'manual',
        name: 'Thủ công',
        startTime: ov.manualScheduleTimes.startTime,
        endTime: ov.manualScheduleTimes.endTime,
        secondStartTime: ov.manualScheduleTimes.secondStartTime ?? null,
        secondEndTime: ov.manualScheduleTimes.secondEndTime ?? null,
        source: 'APPROVED_REQUEST',
        ...(ov.scheduleBranches.length
          ? {
              branchIds: ov.scheduleBranches.map((b) => b.id),
              branchNames: ov.scheduleBranches.map((b) => b.name),
            }
          : {}),
      };
      appliedScheduleOrBranch = true;
    } else if (ov.workSchedule) {
      effectiveSchedule = {
        id: ov.workSchedule.id,
        name: ov.workSchedule.name,
        startTime: ov.workSchedule.startTime,
        endTime: ov.workSchedule.endTime,
        secondStartTime: ov.workSchedule.secondStartTime ?? null,
        secondEndTime: ov.workSchedule.secondEndTime ?? null,
        source: 'APPROVED_REQUEST',
        ...(ov.scheduleBranches.length
          ? {
              branchIds: ov.scheduleBranches.map((b) => b.id),
              branchNames: ov.scheduleBranches.map((b) => b.name),
            }
          : {}),
      };
      appliedScheduleOrBranch = true;
    }

    const hasBranchChange = Boolean(
      ov.branch1 ||
        ov.branchLocation1 ||
        ov.branch2 ||
        ov.branchLocation2 ||
        ov.scheduleBranches.length,
    );
    if (hasBranchChange) {
      const s1 = effectiveSessions.find((s) => s.sequence === 1);
      const s2 = effectiveSessions.find((s) => s.sequence === 2);
      const primaryBranch = ov.branch1 ?? ov.scheduleBranches[0] ?? null;
      const secondaryBranch = ov.branch2 ?? ov.scheduleBranches[1] ?? primaryBranch;

      if (s1 && (ov.branchLocation1 || primaryBranch)) {
        applyBranchToSession(s1, ov.branchLocation1, primaryBranch, ov.appliesTo);
      }
      if (s2 && (ov.branchLocation2 || secondaryBranch)) {
        applyBranchToSession(
          s2,
          ov.branchLocation2 ?? ov.branchLocation1,
          secondaryBranch,
          ov.appliesTo,
        );
      }

      if (primaryBranch) {
        effectiveBranchOverride = primaryBranch;
      }
      const allBranchNames = [
        ...new Set(
          [
            primaryBranch?.name,
            secondaryBranch?.name,
            ...ov.scheduleBranches.map((b) => b.name),
          ].filter((n): n is string => Boolean(n)),
        ),
      ];
      if (allBranchNames.length > 0) {
        effectiveBranchNamesOverride = allBranchNames;
      }
      appliedScheduleOrBranch = true;
    }

    if (appliedScheduleOrBranch) {
      addAppliedSource({
        source: ov.kind,
        domain: 'SCHEDULE_BRANCH',
        requestId: ov.requestId,
        requestType: ov.requestType,
        reviewedAt: ov.reviewedAt,
        label: labelForRequestType(ov.requestType),
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Domain 4: PENALTY_OVERTIME (LATE_ARRIVAL, EARLY_LEAVE, OVERTIME, MISSED_PUNCH penalty)
  // ---------------------------------------------------------------------------
  let latePenaltyWaived = false;
  let earlyLeavePenaltyWaived = false;
  let overtimeApprovedMinutes = 0;
  let missingPunchPenaltyOverride: number | null = null;

  for (const ov of overlays) {
    let appliedPenaltyOt = false;
    if (ov.waivesLatePenalty) {
      latePenaltyWaived = true;
      appliedPenaltyOt = true;
    }
    if (ov.waivesEarlyLeavePenalty) {
      earlyLeavePenaltyWaived = true;
      appliedPenaltyOt = true;
    }
    if (ov.overtimeApprovedMinutes !== null && ov.overtimeApprovedMinutes >= 0) {
      overtimeApprovedMinutes += ov.overtimeApprovedMinutes;
      appliedPenaltyOt = true;
    }
    if (ov.missingPunchPenalty !== null) {
      missingPunchPenaltyOverride = ov.missingPunchPenalty;
      appliedPenaltyOt = true;
    }
    if (appliedPenaltyOt) {
      addAppliedSource({
        source: ov.kind,
        domain: 'PENALTY_OVERTIME',
        requestId: ov.requestId,
        requestType: ov.requestType,
        reviewedAt: ov.reviewedAt,
        label: labelForRequestType(ov.requestType),
      });
    }
  }

  // Admin direct adjustment overrides (from updateAdjustment on Attendance)
  const manualLatePenaltyOverride = isAttendanceApproved
    ? finiteNonNegative(approvalUpdate?.manualLatePenalty)
    : null;
  const manualRewardOverride = isAttendanceApproved
    ? finiteNonNegative(approvalUpdate?.manualReward)
    : null;
  if (isAttendanceApproved && approvalUpdate?.earlyLeavePenaltyWaived === true) {
    earlyLeavePenaltyWaived = true;
  }
  // Honor direct Admin latePenaltyWaived only when there is no non-approved LATE_ARRIVAL correction
  // shadowing it (keeps legacy admin adjustment compatibility while preventing stale waived flags).
  const hasUnapprovedLateCorrection = (input.correctionRequests ?? []).some(
    (c) => c.requestType === 'LATE_ARRIVAL' && c.status !== 'APPROVED',
  );
  const hadLegacyShadowLateItem = Boolean(
    approvalUpdate?.items?.some(
      (it) => it.type === 'LATE_ARRIVAL' && (it.fromCorrectionId || it.source === 'CORRECTION'),
    ),
  );
  if (
    isAttendanceApproved &&
    !latePenaltyWaived &&
    !hasUnapprovedLateCorrection &&
    !hadLegacyShadowLateItem &&
    (attendance?.latePenaltyWaived || approvalUpdate?.latePenaltyWaived === true)
  ) {
    latePenaltyWaived = true;
  }

  // ---------------------------------------------------------------------------
  // Finalize effective summary fields & status flags
  // ---------------------------------------------------------------------------
  const effectiveFirst = effectiveSessions[0] ?? null;
  const effectiveLatestOut =
    [...effectiveSessions].reverse().find((s) => Boolean(s.checkOutAt)) ?? null;
  const effectiveSessionBranch = pickPrimaryBranchFromSessions(effectiveSessions);
  const resolvedEffectiveBranch = effectiveSessionBranch.branchId
    ? effectiveSessionBranch
    : effectiveBranchOverride
      ? {
          branchId: effectiveBranchOverride.id,
          branchCode: effectiveBranchOverride.code,
          branchName: effectiveBranchOverride.name,
        }
      : { branchId: null, branchCode: null, branchName: null };

  const effectiveAttendanceBranchName = buildBranchNamesFromSessions(
    effectiveSessions,
    effectiveBranchNamesOverride ?? undefined,
  );

  // Derive effective status
  let effectiveStatus: string | null = actual.status;
  if (hasApprovedLeave && effectiveSessions.length === 0) {
    effectiveStatus = 'LEAVE';
  } else if (effectiveSessions.length > 0 && effectiveFirst?.checkInAt) {
    if (effectiveSchedule?.startTime) {
      const [h, m] = effectiveSchedule.startTime.split(':').map(Number);
      const startMinutes = h * 60 + m;
      const checkInMinutes = minutesInTimeZone(new Date(effectiveFirst.checkInAt), timezone);
      const isLate = !latePenaltyWaived && checkInMinutes > startMinutes;
      effectiveStatus = isLate ? 'LATE' : 'PRESENT';
    } else {
      effectiveStatus = 'PRESENT';
    }
  }

  const evaluatedFlags = evaluateAttendanceStatusFlags({
    workDate: workDateDb,
    status: effectiveStatus,
    hasApprovedLeave,
    schedule: effectiveSchedule,
    sessions: effectiveSessions
      .filter((s): s is ResolvedAttendanceSessionLayer & { checkInAt: string } =>
        Boolean(s.checkInAt),
      )
      .map((s) => ({
        id: s.id ?? undefined,
        sequence: s.sequence,
        checkInAt: s.checkInAt,
        checkOutAt: s.checkOutAt,
      })),
    fallbackCheckInAt: effectiveFirst?.checkInAt ?? null,
    fallbackCheckOutAt: effectiveLatestOut?.checkOutAt ?? null,
    timezone,
    now,
  });

  const pendingRequestIds = [...new Set(input.pendingRequestIds ?? [])];

  return {
    employeeId: input.employeeId,
    workDate: dateIso,
    actual,
    effective: {
      checkInAt: effectiveFirst?.checkInAt ?? null,
      checkOutAt: effectiveLatestOut?.checkOutAt ?? null,
      checkInLocationId: effectiveFirst?.checkInLocationId ?? null,
      checkOutLocationId: effectiveLatestOut?.checkOutLocationId ?? null,
      branchId: resolvedEffectiveBranch.branchId,
      branchCode: resolvedEffectiveBranch.branchCode,
      branchName: resolvedEffectiveBranch.branchName,
      attendanceBranchName: effectiveAttendanceBranchName,
      schedule: effectiveSchedule,
      status: effectiveStatus,
      punchCompleteness: computePunchCompleteness(effectiveSessions),
      sessions: effectiveSessions,
      hasApprovedOverlay: appliedSources.length > 0,
      hasApprovedLeave,
      leaveRequestId,
      leaveTypeName,
      leaveIsPaid,
      latePenaltyWaived,
      earlyLeavePenaltyWaived,
      overtimeApprovedMinutes,
      missingPunchPenaltyOverride,
      manualLatePenaltyOverride,
      manualRewardOverride,
      isWrongShift: evaluatedFlags.isWrongShift,
      isForgotCheckout: evaluatedFlags.isForgotCheckout,
      wrongShiftMinutes: evaluatedFlags.wrongShiftMinutes,
      statusFlags: evaluatedFlags.statusFlags,
    },
    appliedSources,
    hasPendingRequest: pendingRequestIds.length > 0,
    pendingRequestIds,
  };
}

export interface EffectiveAttendanceCacheInvalidationScope {
  employeeIds?: string[];
  dates?: string[];
}

interface EffectiveAttendanceCacheEntry {
  value: Map<string, ResolvedAttendanceDay>;
  employeeIds: Set<string>;
  startIso: string;
  endIso: string;
  expiresAt: number;
  version: number;
}

const EFFECTIVE_ATTENDANCE_CACHE_TTL_MS = 20_000;
const EFFECTIVE_ATTENDANCE_CACHE_MAX_ENTRIES = 200;

const EFFECTIVE_ATTENDANCE_PRISMA_MODELS = [
  'Attendance',
  'AttendanceSession',
  'AttendanceCorrectionRequest',
  'AttendanceExceptionRequest',
  'LeaveRequest',
  'EmployeeDailySchedule',
  'EmployeeDailyScheduleSegment',
  'EmployeeScheduleOverride',
  'EmployeeWorkScheduleAssignment',
  'WorkRosterMonth',
  'WorkSchedule',
] as const;

const EFFECTIVE_ATTENDANCE_MOCK_DELEGATES = [
  'attendance',
  'attendanceSession',
  'attendanceCorrectionRequest',
  'attendanceExceptionRequest',
  'leaveRequest',
  'employeeDailySchedule',
  'employeeScheduleOverride',
  'employeeWorkScheduleAssignment',
  'workRosterMonth',
  'workSchedule',
] as const;

const MOCK_WRITE_METHODS = [
  'create',
  'createMany',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
] as const;

let effectiveAttendanceCacheVersion = 0;
const effectiveAttendanceCachesByPrisma = new WeakMap<
  object,
  Map<string, EffectiveAttendanceCacheEntry>
>();
const activeEffectiveAttendanceCacheRefs = new Set<
  WeakRef<Map<string, EffectiveAttendanceCacheEntry>>
>();
const observedMockPrismaClients = new WeakSet<object>();

function observeMockPrismaWrites(prisma: object): void {
  if (observedMockPrismaClients.has(prisma)) return;
  if (typeof (prisma as { $use?: unknown }).$use === 'function') return;
  observedMockPrismaClients.add(prisma);

  const clientRecord = prisma as Record<string, Record<string, unknown> | undefined>;
  for (const delegateName of EFFECTIVE_ATTENDANCE_MOCK_DELEGATES) {
    const delegate = clientRecord[delegateName];
    if (!delegate || typeof delegate !== 'object') continue;
    for (const methodName of MOCK_WRITE_METHODS) {
      const original = delegate[methodName];
      if (typeof original !== 'function') continue;
      try {
        delegate[methodName] = new Proxy(original, {
          apply(target, thisArg, argArray) {
            const ret = Reflect.apply(target, thisArg, argArray);
            const invalidate = () => {
              effectiveAttendanceCachesByPrisma.get(prisma)?.clear();
            };
            if (ret && typeof (ret as PromiseLike<unknown>).then === 'function') {
              return Promise.resolve(ret).then((resolved) => {
                invalidate();
                return resolved;
              });
            }
            invalidate();
            return ret;
          },
        });
      } catch {
        // Skip non-writable mock properties safely.
      }
    }
  }
}

registerPrismaModelWriteHook(EFFECTIVE_ATTENDANCE_PRISMA_MODELS, () => {
  invalidateEffectiveAttendanceCache();
});

function getResolverCacheMap(prisma: object): Map<string, EffectiveAttendanceCacheEntry> {
  let map = effectiveAttendanceCachesByPrisma.get(prisma);
  if (!map) {
    map = new Map<string, EffectiveAttendanceCacheEntry>();
    effectiveAttendanceCachesByPrisma.set(prisma, map);
    activeEffectiveAttendanceCacheRefs.add(new WeakRef(map));
  }
  return map;
}

/**
 * Invalidates in-memory `EffectiveAttendanceResolver` cache entries.
 * When called without scope (or empty scope), clears all cached entries immediately.
 */
export function invalidateEffectiveAttendanceCache(
  scope?: EffectiveAttendanceCacheInvalidationScope,
): void {
  const scopeEmployeeIds = new Set((scope?.employeeIds ?? []).filter(Boolean));
  const scopeDates = (scope?.dates ?? [])
    .filter((d): d is string => typeof d === 'string' && d.trim().length >= 10)
    .map((d) => d.trim().slice(0, 10));

  const clearAll = scopeEmployeeIds.size === 0 && scopeDates.length === 0;
  if (clearAll) {
    effectiveAttendanceCacheVersion += 1;
  }

  for (const ref of activeEffectiveAttendanceCacheRefs) {
    const map = ref.deref();
    if (!map) {
      activeEffectiveAttendanceCacheRefs.delete(ref);
      continue;
    }
    if (clearAll) {
      map.clear();
      continue;
    }
    for (const [key, entry] of map.entries()) {
      const employeeMatches =
        scopeEmployeeIds.size === 0 ||
        [...entry.employeeIds].some((id) => scopeEmployeeIds.has(id));
      const dateMatches =
        scopeDates.length === 0 ||
        scopeDates.some((dateIso) => dateIso >= entry.startIso && dateIso <= entry.endIso);
      if (employeeMatches && dateMatches) {
        map.delete(key);
      }
    }
  }
}

@Injectable()
export class EffectiveAttendanceResolver {
  constructor(private readonly prisma: PrismaService) {
    if (prisma && typeof prisma === 'object') {
      observeMockPrismaWrites(prisma);
    }
  }

  /**
   * Batch-resolves `actual` and `effective` attendance layers for all `(employeeId, workDate)`
   * pairs in `[startDate, endDate]` using a fixed set of batched queries (0 N+1) with a
   * short-lived in-memory cache (TTL 20s, max 200 entries).
   */
  async resolveBatch(
    input: ResolveAttendanceBatchInput,
  ): Promise<Map<string, ResolvedAttendanceDay>> {
    const result = new Map<string, ResolvedAttendanceDay>();
    const uniqueEmployeeIds = [...new Set(input.employeeIds.filter(Boolean))];
    if (uniqueEmployeeIds.length === 0) return result;

    const startIso = normalizeIsoDate(input.startDate);
    const endIso = normalizeIsoDate(input.endDate);
    const startDateDb = workDateFromIsoDate(startIso);
    const endDateDb = workDateFromIsoDate(endIso);
    if (endDateDb < startDateDb) return result;

    const timezone = input.timezone
      ? resolveSafeTimezone(input.timezone)
      : await loadCompanyTimezone(this.prisma);
    const respectGeneratedRosterMonth = input.respectGeneratedRosterMonth ?? true;
    const sortedEmployeeIds = [...uniqueEmployeeIds].sort();
    const nowKey = input.now ? String(input.now.getTime()) : 'live';
    const cacheKey = `${sortedEmployeeIds.join(',')}|${startIso}|${endIso}|${timezone}|${respectGeneratedRosterMonth ? '1' : '0'}|${nowKey}`;

    const cacheMap = getResolverCacheMap(this.prisma);
    const cacheNowMs = Date.now();
    const cached = cacheMap.get(cacheKey);
    if (cached) {
      if (cached.version === effectiveAttendanceCacheVersion && cacheNowMs < cached.expiresAt) {
        // Refresh recency for LRU eviction and clone to prevent caller mutation.
        cacheMap.delete(cacheKey);
        cacheMap.set(cacheKey, cached);
        return structuredClone(cached.value);
      }
      cacheMap.delete(cacheKey);
    }

    const now = input.now ?? new Date();
    const cacheVersionAtStart = effectiveAttendanceCacheVersion;

    const monthStarts: Date[] = [];
    const monthCursor = new Date(
      Date.UTC(startDateDb.getUTCFullYear(), startDateDb.getUTCMonth(), 1),
    );
    const endMonth = new Date(Date.UTC(endDateDb.getUTCFullYear(), endDateDb.getUTCMonth(), 1));
    while (monthCursor <= endMonth) {
      monthStarts.push(new Date(monthCursor));
      monthCursor.setUTCMonth(monthCursor.getUTCMonth() + 1);
    }

    const [
      attendances,
      correctionRequests,
      exceptionRequests,
      leaveRequests,
      dailySchedules,
      scheduleOverrides,
      scheduleAssignments,
      rosterMonths,
      pendingCorrections,
      pendingExceptions,
    ] = await Promise.all([
      typeof this.prisma.attendance?.findMany === 'function'
        ? this.prisma.attendance.findMany({
            where: {
              employeeId: { in: uniqueEmployeeIds },
              workDate: { gte: startDateDb, lte: endDateDb },
            },
            select: {
              id: true,
              employeeId: true,
              workDate: true,
              checkInAt: true,
              checkOutAt: true,
              checkInLocationId: true,
              checkOutLocationId: true,
              status: true,
              approvalStatus: true,
              exceptionType: true,
              approvalUpdate: true,
              manualWorkScheduleId: true,
              manualWorkScheduleName: true,
              latePenaltyWaived: true,
              approvalReviewedAt: true,
              deviceInfo: true,
              sessions: {
                orderBy: [{ sequence: 'asc' }, { checkInAt: 'asc' }],
                select: {
                  id: true,
                  sequence: true,
                  checkInAt: true,
                  checkOutAt: true,
                  checkInLocationId: true,
                  checkOutLocationId: true,
                  source: true,
                  editedById: true,
                  editedAt: true,
                },
              },
            },
          })
        : Promise.resolve([]),
      typeof this.prisma.attendanceCorrectionRequest?.findMany === 'function'
        ? this.prisma.attendanceCorrectionRequest.findMany({
            where: {
              employeeId: { in: uniqueEmployeeIds },
              workDate: { gte: startDateDb, lte: endDateDb },
              status: 'APPROVED',
            },
            include: {
              workSchedule: {
                select: {
                  id: true,
                  name: true,
                  startTime: true,
                  endTime: true,
                  secondStartTime: true,
                  secondEndTime: true,
                },
              },
              branch: { select: { id: true, code: true, name: true } },
              branchLocation: {
                select: {
                  id: true,
                  branchId: true,
                  branch: { select: { id: true, code: true, name: true } },
                },
              },
              secondBranch: { select: { id: true, code: true, name: true } },
              secondBranchLocation: {
                select: {
                  id: true,
                  branchId: true,
                  branch: { select: { id: true, code: true, name: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      typeof this.prisma.attendanceExceptionRequest?.findMany === 'function'
        ? this.prisma.attendanceExceptionRequest.findMany({
            where: {
              OR: [
                { employeeId: { in: uniqueEmployeeIds } },
                { targetEmployeeId: { in: uniqueEmployeeIds } },
              ],
              workDate: { gte: startDateDb, lte: endDateDb },
              status: 'APPROVED',
            },
            include: {
              workSchedule: {
                select: {
                  id: true,
                  name: true,
                  startTime: true,
                  endTime: true,
                  secondStartTime: true,
                  secondEndTime: true,
                },
              },
              branchLocation: {
                select: {
                  id: true,
                  branchId: true,
                  branch: { select: { id: true, code: true, name: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      typeof this.prisma.leaveRequest?.findMany === 'function'
        ? this.prisma.leaveRequest.findMany({
            where: {
              employeeId: { in: uniqueEmployeeIds },
              status: 'APPROVED',
              startDate: { lte: endDateDb },
              endDate: { gte: startDateDb },
            },
            select: {
              id: true,
              employeeId: true,
              status: true,
              startDate: true,
              endDate: true,
              updatedAt: true,
              leaveType: { select: { name: true, isPaid: true } },
            },
          })
        : Promise.resolve([]),
      typeof this.prisma.employeeDailySchedule?.findMany === 'function'
        ? this.prisma.employeeDailySchedule.findMany({
            where: {
              employeeId: { in: uniqueEmployeeIds },
              workDate: { gte: startDateDb, lte: endDateDb },
            },
            include: {
              workSchedule: {
                select: {
                  id: true,
                  name: true,
                  startTime: true,
                  endTime: true,
                  secondStartTime: true,
                  secondEndTime: true,
                },
              },
              segments: {
                orderBy: { sequence: 'asc' },
                select: {
                  startTime: true,
                  endTime: true,
                  branchId: true,
                  branch: { select: { id: true, code: true, name: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      typeof this.prisma.employeeScheduleOverride?.findMany === 'function'
        ? this.prisma.employeeScheduleOverride.findMany({
            where: {
              employeeId: { in: uniqueEmployeeIds },
              workDate: { gte: startDateDb, lte: endDateDb },
            },
            include: {
              workSchedule: {
                select: {
                  id: true,
                  name: true,
                  startTime: true,
                  endTime: true,
                  secondStartTime: true,
                  secondEndTime: true,
                },
              },
            },
          })
        : Promise.resolve([]),
      typeof this.prisma.employeeWorkScheduleAssignment?.findMany === 'function'
        ? this.prisma.employeeWorkScheduleAssignment.findMany({
            where: {
              employeeId: { in: uniqueEmployeeIds },
              effectiveFrom: { lte: endDateDb },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: startDateDb } }],
            },
            include: {
              workSchedule: {
                select: {
                  id: true,
                  name: true,
                  startTime: true,
                  endTime: true,
                  secondStartTime: true,
                  secondEndTime: true,
                },
              },
            },
            orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
          })
        : Promise.resolve([]),
      typeof this.prisma.workRosterMonth?.findMany === 'function'
        ? this.prisma.workRosterMonth.findMany({
            where: { monthStart: { in: monthStarts } },
            select: { monthStart: true },
          })
        : Promise.resolve([]),
      typeof this.prisma.attendanceCorrectionRequest?.findMany === 'function'
        ? this.prisma.attendanceCorrectionRequest.findMany({
            where: {
              employeeId: { in: uniqueEmployeeIds },
              workDate: { gte: startDateDb, lte: endDateDb },
              status: { in: ['PENDING', 'NEEDS_MORE_INFO'] },
            },
            select: { id: true, employeeId: true, workDate: true },
          })
        : Promise.resolve([]),
      typeof this.prisma.attendanceExceptionRequest?.findMany === 'function'
        ? this.prisma.attendanceExceptionRequest.findMany({
            where: {
              employeeId: { in: uniqueEmployeeIds },
              workDate: { gte: startDateDb, lte: endDateDb },
              status: { in: ['PENDING', 'NEEDS_MORE_INFO'] },
            },
            select: { id: true, employeeId: true, workDate: true },
          })
        : Promise.resolve([]),
    ]);

    // Collect auxiliary IDs for secondary batch resolution (locations, schedules, branches)
    const locationIds = new Set<string>();
    const scheduleIds = new Set<string>();
    const branchIds = new Set<string>();

    for (const att of attendances as ResolverAttendanceRecordInput[]) {
      if (att.checkInLocationId) locationIds.add(att.checkInLocationId);
      if (att.checkOutLocationId) locationIds.add(att.checkOutLocationId);
      if (att.manualWorkScheduleId) scheduleIds.add(att.manualWorkScheduleId);
      for (const s of att.sessions ?? []) {
        if (s.checkInLocationId) locationIds.add(s.checkInLocationId);
        if (s.checkOutLocationId) locationIds.add(s.checkOutLocationId);
      }
      const au = asObject(att.approvalUpdate) as LegacyApprovalUpdateShape | null;
      if (au?.branchLocationId) locationIds.add(au.branchLocationId);
      if (au?.workScheduleId) scheduleIds.add(au.workScheduleId);
      for (const bid of au?.workScheduleBranchIds ?? []) branchIds.add(bid);
      for (const item of au?.items ?? []) {
        if (item.branchLocationId) locationIds.add(item.branchLocationId);
        if (item.workScheduleId) scheduleIds.add(item.workScheduleId);
        for (const bid of item.workScheduleBranchIds ?? []) branchIds.add(bid);
      }
    }

    for (const exc of exceptionRequests as ResolverExceptionRequestInput[]) {
      if (exc.branchLocationId && !exc.branchLocation) locationIds.add(exc.branchLocationId);
      if (exc.workScheduleId && !exc.workSchedule) scheduleIds.add(exc.workScheduleId);
      for (const bid of exc.workScheduleBranchIds ?? []) branchIds.add(bid);
    }

    for (const corr of correctionRequests as ResolverCorrectionRequestInput[]) {
      if (corr.branchLocationId && !corr.branchLocation) locationIds.add(corr.branchLocationId);
      if (corr.secondBranchLocationId && !corr.secondBranchLocation)
        locationIds.add(corr.secondBranchLocationId);
      if (corr.branchId && !corr.branch) branchIds.add(corr.branchId);
      if (corr.secondBranchId && !corr.secondBranch) branchIds.add(corr.secondBranchId);
      if (corr.workScheduleId && !corr.workSchedule) scheduleIds.add(corr.workScheduleId);
    }

    const [locations, extraSchedules, extraBranches] = await Promise.all([
      locationIds.size > 0 && typeof this.prisma.branchLocation?.findMany === 'function'
        ? this.prisma.branchLocation.findMany({
            where: { id: { in: [...locationIds] } },
            select: {
              id: true,
              branchId: true,
              branch: { select: { id: true, code: true, name: true } },
            },
          })
        : Promise.resolve([]),
      scheduleIds.size > 0 && typeof this.prisma.workSchedule?.findMany === 'function'
        ? this.prisma.workSchedule.findMany({
            where: { id: { in: [...scheduleIds] } },
            select: {
              id: true,
              name: true,
              startTime: true,
              endTime: true,
              secondStartTime: true,
              secondEndTime: true,
            },
          })
        : Promise.resolve([]),
      branchIds.size > 0 && typeof this.prisma.branch?.findMany === 'function'
        ? this.prisma.branch.findMany({
            where: { id: { in: [...branchIds] } },
            select: { id: true, code: true, name: true },
          })
        : Promise.resolve([]),
    ]);

    const locationById = new Map<string, LocationInfoRef>();
    for (const loc of locations as LocationInfoRef[]) {
      locationById.set(loc.id, loc);
    }
    const branchById = new Map<string, BranchInfoRef>();
    for (const b of extraBranches as BranchInfoRef[]) {
      branchById.set(b.id, b);
    }
    for (const loc of locationById.values()) {
      if (loc.branch) branchById.set(loc.branch.id, loc.branch);
    }
    const scheduleById = new Map<string, WorkScheduleInfoRef>();
    for (const ws of extraSchedules as WorkScheduleInfoRef[]) {
      scheduleById.set(ws.id, ws);
    }

    // Index loaded records by `${employeeId}:${YYYY-MM-DD}`
    const attendanceByKey = new Map<string, ResolverAttendanceRecordInput>();
    for (const att of attendances as ResolverAttendanceRecordInput[]) {
      const key = `${att.employeeId}:${normalizeIsoDate(att.workDate)}`;
      attendanceByKey.set(key, att);
    }

    const correctionsByKey = new Map<string, ResolverCorrectionRequestInput[]>();
    for (const corr of correctionRequests as ResolverCorrectionRequestInput[]) {
      const key = `${corr.employeeId}:${normalizeIsoDate(corr.workDate)}`;
      const list = correctionsByKey.get(key) ?? [];
      list.push({ ...corr, status: corr.status ?? 'APPROVED' });
      correctionsByKey.set(key, list);
    }

    const exceptionsByKey = new Map<string, ResolverExceptionRequestInput[]>();
    for (const exc of exceptionRequests as ResolverExceptionRequestInput[]) {
      const dateStr = normalizeIsoDate(exc.workDate);
      const effectiveEmpId =
        exc.exceptionType === 'FACE_UNRECOGNIZED' && exc.targetEmployeeId
          ? exc.targetEmployeeId
          : exc.employeeId;
      const key = `${effectiveEmpId}:${dateStr}`;
      const list = exceptionsByKey.get(key) ?? [];
      list.push({ ...exc, status: exc.status ?? 'APPROVED' });
      exceptionsByKey.set(key, list);
    }

    const leavesByEmployee = new Map<string, ResolverLeaveRequestInput[]>();
    for (const lr of leaveRequests as ResolverLeaveRequestInput[]) {
      const list = leavesByEmployee.get(lr.employeeId) ?? [];
      list.push({ ...lr, status: lr.status ?? 'APPROVED' });
      leavesByEmployee.set(lr.employeeId, list);
    }

    const dailyScheduleByKey = new Map<string, ResolverDailyScheduleInput>();
    for (const ds of dailySchedules as ResolverDailyScheduleInput[]) {
      const key = `${ds.employeeId}:${normalizeIsoDate(ds.workDate)}`;
      dailyScheduleByKey.set(key, ds);
    }

    const overrideByKey = new Map<string, ResolverScheduleOverrideInput>();
    for (const ov of scheduleOverrides as ResolverScheduleOverrideInput[]) {
      const key = `${ov.employeeId}:${normalizeIsoDate(ov.workDate)}`;
      overrideByKey.set(key, ov);
    }

    const assignmentsByEmployee = new Map<string, ResolverScheduleAssignmentInput[]>();
    for (const asgn of scheduleAssignments as ResolverScheduleAssignmentInput[]) {
      const list = assignmentsByEmployee.get(asgn.employeeId) ?? [];
      list.push(asgn);
      assignmentsByEmployee.set(asgn.employeeId, list);
    }

    const rosterMonthKeys = new Set(
      (rosterMonths as Array<{ monthStart: Date }>).map((m) =>
        m.monthStart.toISOString().slice(0, 7),
      ),
    );

    const pendingByKey = new Map<string, string[]>();
    const addPending = (empId: string, wd: Date | string, reqId: string) => {
      const key = `${empId}:${normalizeIsoDate(wd)}`;
      const list = pendingByKey.get(key) ?? [];
      list.push(reqId);
      pendingByKey.set(key, list);
    };
    for (const pc of pendingCorrections as Array<{
      id: string;
      employeeId: string;
      workDate: Date;
    }>) {
      addPending(pc.employeeId, pc.workDate, pc.id);
    }
    for (const pe of pendingExceptions as Array<{
      id: string;
      employeeId: string;
      workDate: Date;
    }>) {
      addPending(pe.employeeId, pe.workDate, pe.id);
    }
    for (const att of attendances as ResolverAttendanceRecordInput[]) {
      if (att.approvalStatus === 'PENDING') {
        addPending(att.employeeId, att.workDate, att.id);
      }
    }

    // Iterate every (employeeId, date) in range
    const allDateIsos: string[] = [];
    for (
      let cursor = new Date(startDateDb);
      cursor <= endDateDb;
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    ) {
      allDateIsos.push(isoDateInTimeZone(cursor, 'UTC'));
    }

    for (const employeeId of uniqueEmployeeIds) {
      const empLeaves = leavesByEmployee.get(employeeId) ?? [];
      const empAssignments = assignmentsByEmployee.get(employeeId) ?? [];

      for (const dateIso of allDateIsos) {
        const key = `${employeeId}:${dateIso}`;
        const monthKey = dateIso.slice(0, 7);
        const resolved = resolveAttendanceDayFromInputs({
          employeeId,
          workDate: dateIso,
          timezone,
          now,
          respectGeneratedRosterMonth,
          rosterMonthExists: rosterMonthKeys.has(monthKey),
          attendance: attendanceByKey.get(key),
          correctionRequests: correctionsByKey.get(key),
          exceptionRequests: exceptionsByKey.get(key),
          leaveRequests: empLeaves,
          dailySchedule: dailyScheduleByKey.get(key),
          scheduleOverride: overrideByKey.get(key),
          scheduleAssignments: empAssignments,
          locationById,
          branchById,
          scheduleById,
          pendingRequestIds: pendingByKey.get(key),
        });
        result.set(key, resolved);
      }
    }

    if (cacheVersionAtStart === effectiveAttendanceCacheVersion) {
      if (cacheMap.has(cacheKey)) {
        cacheMap.delete(cacheKey);
      }
      while (cacheMap.size >= EFFECTIVE_ATTENDANCE_CACHE_MAX_ENTRIES) {
        const oldestKey = cacheMap.keys().next().value;
        if (oldestKey === undefined) break;
        cacheMap.delete(oldestKey);
      }
      cacheMap.set(cacheKey, {
        value: structuredClone(result),
        employeeIds: new Set(sortedEmployeeIds),
        startIso,
        endIso,
        expiresAt: Date.now() + EFFECTIVE_ATTENDANCE_CACHE_TTL_MS,
        version: cacheVersionAtStart,
      });
    }

    return result;
  }

  /**
   * Batch-resolves an arbitrary list of `(employeeId, workDate)` keys.
   */
  async resolveKeys(
    keys: readonly ResolveAttendanceKeyInput[],
    options?: { timezone?: string; now?: Date; respectGeneratedRosterMonth?: boolean },
  ): Promise<Map<string, ResolvedAttendanceDay>> {
    if (keys.length === 0) return new Map();
    const employeeIds = [...new Set(keys.map((k) => k.employeeId).filter(Boolean))];
    const dateIsos = keys.map((k) => normalizeIsoDate(k.workDate)).sort();
    return this.resolveBatch({
      employeeIds,
      startDate: dateIsos[0],
      endDate: dateIsos[dateIsos.length - 1],
      timezone: options?.timezone,
      now: options?.now,
      respectGeneratedRosterMonth: options?.respectGeneratedRosterMonth,
    });
  }

  /**
   * Resolves a single `(employeeId, workDate)`.
   */
  async resolveSingle(
    employeeId: string,
    workDate: Date | string,
    options?: { timezone?: string; now?: Date; respectGeneratedRosterMonth?: boolean },
  ): Promise<ResolvedAttendanceDay> {
    const dateIso = normalizeIsoDate(workDate);
    const batch = await this.resolveBatch({
      employeeIds: [employeeId],
      startDate: dateIso,
      endDate: dateIso,
      timezone: options?.timezone,
      now: options?.now,
      respectGeneratedRosterMonth: options?.respectGeneratedRosterMonth,
    });
    return (
      batch.get(`${employeeId}:${dateIso}`) ??
      resolveAttendanceDayFromInputs({
        employeeId,
        workDate: dateIso,
        timezone: options?.timezone,
        now: options?.now,
      })
    );
  }
}
