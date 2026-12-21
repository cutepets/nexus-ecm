export const ATTENDANCE_CORRECTION_TYPES = [
  'MISSED_PUNCH',
  'LATE_ARRIVAL',
  'EARLY_LEAVE',
  'OVERTIME',
  'SCHEDULE_CHANGE',
] as const;

export type AttendanceCorrectionType = (typeof ATTENDANCE_CORRECTION_TYPES)[number];

export const ATTENDANCE_EXCEPTION_APPROVAL_TYPES = [
  'WRONG_SCHEDULE',
  'GPS_UNAVAILABLE',
  'GPS_PERMISSION_DENIED',
  'OUTSIDE_GEOFENCE',
  'CAMERA_PERMISSION_DENIED',
  'FACE_UNRECOGNIZED',
  'MANUAL_ATTENDANCE',
  'OTHER',
] as const;

export type AttendanceExceptionApprovalType = (typeof ATTENDANCE_EXCEPTION_APPROVAL_TYPES)[number];

/**
 * The 6 attendance incident types that must NOT be selected manually by employees.
 * They are only suggested (with a prefilled approval request) after 3 failed
 * attendance attempts of the same incident type within the same workday.
 */
export const ATTENDANCE_INCIDENT_TYPES = [
  'GPS_UNAVAILABLE',
  'GPS_PERMISSION_DENIED',
  'OUTSIDE_GEOFENCE',
  'CAMERA_PERMISSION_DENIED',
  'FACE_UNRECOGNIZED',
  'OTHER',
] as const;

export type AttendanceIncidentType = (typeof ATTENDANCE_INCIDENT_TYPES)[number];

export const ATTENDANCE_INCIDENT_THRESHOLD = 3;

export const ATTENDANCE_INCIDENT_LABELS: Record<AttendanceIncidentType, string> = {
  GPS_UNAVAILABLE: 'Lỗi GPS',
  GPS_PERMISSION_DENIED: 'Chưa cấp quyền GPS',
  OUTSIDE_GEOFENCE: 'Ngoài điểm chấm công',
  CAMERA_PERMISSION_DENIED: 'Không cấp quyền camera',
  FACE_UNRECOGNIZED: 'Lỗi nhận diện khuôn mặt',
  OTHER: 'Sự cố chấm công khác',
};

export function isAttendanceIncidentType(value: string): value is AttendanceIncidentType {
  return (ATTENDANCE_INCIDENT_TYPES as readonly string[]).includes(value);
}

export type AttendanceIncidentAppliesTo = 'CHECK_IN' | 'CHECK_OUT';

export interface RecordAttendanceIncidentInput {
  incidentType: AttendanceIncidentType;
  appliesTo?: AttendanceIncidentAppliesTo;
  attemptKey?: string;
  branchId?: string;
  branchLocationId?: string;
  workScheduleId?: string;
  distanceMeters?: number;
  radiusMeters?: number;
  errorMessage?: string;
}

export interface AttendanceIncidentPrefill {
  source: 'ATTENDANCE';
  requestType: AttendanceIncidentType;
  incidentType: AttendanceIncidentType;
  incidentLabel: string;
  workDate: string;
  appliesTo: AttendanceIncidentAppliesTo;
  workScheduleId: string | null;
  workScheduleName: string | null;
  startTime: string | null;
  endTime: string | null;
  secondStartTime: string | null;
  secondEndTime: string | null;
  isSplitShift: boolean;
  branchId: string | null;
  branchName: string | null;
  branchLocationId: string | null;
  branchLocationName: string | null;
  targetEmployeeId: string | null;
  proposedTime: string;
  proposedDateTime: string;
  proposedCheckIn: string | null;
  proposedCheckOut: string | null;
  reason: string;
}

export interface AttendanceIncidentState {
  incidentType: AttendanceIncidentType;
  incidentLabel: string;
  workDate: string;
  appliesTo: AttendanceIncidentAppliesTo;
  failureCount: number;
  threshold: number;
  remainingAttempts: number;
  deduplicated: boolean;
  suggestApprovalRequest: boolean;
  lastFailedAt: string;
  prefill: AttendanceIncidentPrefill | null;
}

export interface AttendanceIncidentStatusResponse {
  workDate: string;
  threshold: number;
  items: AttendanceIncidentState[];
  suggestions: AttendanceIncidentState[];
  eligibleIncidentTypes: AttendanceIncidentType[];
}

export const WORK_APPROVAL_REQUEST_TYPES = [
  ...ATTENDANCE_CORRECTION_TYPES,
  'LEAVE',
  ...ATTENDANCE_EXCEPTION_APPROVAL_TYPES,
] as const;

export type WorkApprovalRequestType = (typeof WORK_APPROVAL_REQUEST_TYPES)[number];

export const WORK_APPROVAL_SOURCES = ['CORRECTION', 'LEAVE', 'ATTENDANCE'] as const;

export type WorkApprovalSource = (typeof WORK_APPROVAL_SOURCES)[number];

/** Tiền tố mã ngắn theo nguồn phiếu (Item 1023). */
export const WORK_APPROVAL_CODE_PREFIX: Record<WorkApprovalSource, string> = {
  ATTENDANCE: 'CC',
  CORRECTION: 'DC',
  LEAVE: 'NP',
};
export const WORK_APPROVAL_CODE_MIN_LENGTH = 8;

/**
 * Mã ngắn ổn định từ ID: tiền tố nguồn + đuôi ID (phần ngẫu nhiên của cuid), viết hoa.
 * API kéo dài `length` khi đuôi trùng trong cùng nguồn; UI chỉ dùng mặc định khi thiếu `code`.
 */
export function formatWorkApprovalCode(
  source: WorkApprovalSource,
  id: string,
  length: number = WORK_APPROVAL_CODE_MIN_LENGTH,
): string {
  return `${WORK_APPROVAL_CODE_PREFIX[source]}-${id.slice(-length).toUpperCase()}`;
}

export const WORK_APPROVAL_CATEGORIES = [
  'LEAVE',
  'MISSED_PUNCH',
  'SCHEDULE_CHANGE',
  'LATE_EARLY',
  'OVERTIME',
  'INCIDENT',
  'OTHER',
] as const;

export type WorkApprovalCategory = (typeof WORK_APPROVAL_CATEGORIES)[number];

export const WORK_APPROVAL_STATUSES = [
  'PENDING',
  'NEEDS_MORE_INFO',
  'APPROVED',
  'REJECTED',
  'WITHDRAWN',
] as const;

export type UnifiedWorkApprovalStatus = (typeof WORK_APPROVAL_STATUSES)[number];

export type WorkApprovalViewMode = 'all' | 'mine' | 'actionable';

export interface ManualScheduleTimesPayload {
  startTime: string;
  endTime: string;
  secondStartTime?: string | null;
  secondEndTime?: string | null;
}

export interface UnifiedAttendanceApprovalDetailItem {
  type: string;
  decision: 'PENDING' | 'APPROVED' | 'REJECTED';
  note?: string | null;
  proposedCheckIn?: string | null;
  proposedCheckOut?: string | null;
  proposedCheckIn2?: string | null;
  proposedCheckOut2?: string | null;
  workScheduleId?: string | null;
  workScheduleName?: string | null;
  workScheduleBranchIds?: string[];
  branchLocationId?: string | null;
  targetEmployeeId?: string | null;
  overtimeMinutes?: number | null;
  overtimeApprovedMinutes?: number | null;
  manualScheduleTimes?: ManualScheduleTimesPayload | null;
  missingPunchPenalty?: number | null;
  fromCorrectionId?: string | null;
}

export const ATTENDANCE_SESSION_SOURCES = ['ACTUAL_PUNCH', 'ADMIN_EDIT', 'LEGACY'] as const;

export type AttendanceSessionSourceType = (typeof ATTENDANCE_SESSION_SOURCES)[number];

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
  statusFlags: Array<'WRONG_SHIFT' | 'FORGOT_CHECKOUT'>;
}

export interface ResolvedAttendanceLayers {
  actual: ResolvedAttendanceActualLayer;
  effective: ResolvedAttendanceEffectiveLayer;
  appliedSources: EffectiveAppliedSource[];
}

export interface UnifiedAttendanceApprovalMeta {
  exceptionType: string | null;
  approvalStatus: 'APPROVED' | 'PENDING' | 'REJECTED';
  approvalDisplayStatus: 'APPROVED' | 'PENDING' | 'REJECTED' | 'NEEDS_MORE_INFO' | null;
  approvalRequestNote: string | null;
  approvalReviewNote: string | null;
  approvalReasons: string[];
  approvalItems: UnifiedAttendanceApprovalDetailItem[];
  approvalEvidencePhotos: string[];
  appliesTo: 'CHECK_IN' | 'CHECK_OUT' | null;
  targetEmployeeId: string | null;
  isManualAttendance: boolean;
  checkInAt: string | null;
  checkOutAt: string | null;
  manualWorkScheduleId: string | null;
  manualWorkScheduleName: string | null;
  manualScheduleTimes?: ManualScheduleTimesPayload | null;
  attendanceBranchName: string | null;
  sessions: Array<{
    id: string;
    sequence: number;
    checkInAt: string;
    checkOutAt: string | null;
    checkInLocationId: string | null;
    checkOutLocationId: string | null;
    attendanceBranchName: string | null;
    source?: AttendanceSessionSourceType;
    editedById?: string | null;
    editedAt?: string | null;
  }>;
  actual?: ResolvedAttendanceActualLayer | null;
  effective?: ResolvedAttendanceEffectiveLayer | null;
  appliedSources?: EffectiveAppliedSource[];
}

export interface WorkApprovalCountsByStatus {
  ALL: number;
  PENDING: number;
  NEEDS_MORE_INFO: number;
  APPROVED: number;
  REJECTED: number;
  WITHDRAWN: number;
}

export interface WorkApprovalListResponse {
  items: UnifiedWorkApprovalItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  countsByStatus: WorkApprovalCountsByStatus;
}

export interface ManualAttendanceSuggestion {
  workDate: string;
  workScheduleId: string | null;
  workScheduleName: string | null;
  startTime: string | null;
  endTime: string | null;
  secondStartTime: string | null;
  secondEndTime: string | null;
  isSplitShift: boolean;
  branchId: string | null;
  branchName: string | null;
  branchLocationId: string | null;
  secondBranchId: string | null;
  secondBranchName: string | null;
  secondBranchLocationId: string | null;
}

export interface WorkApprovalHistoryChange {
  field: string;
  label: string;
  before: string | null;
  after: string | null;
}

export interface UnifiedWorkApprovalHistoryItem {
  id: string;
  action: string;
  note: string | null;
  actorId: string | null;
  actorName: string | null;
  createdAt: string;
  editedByManager?: boolean;
  editNote?: string | null;
  changes?: WorkApprovalHistoryChange[];
}

export interface UnifiedWorkApprovalItem {
  id: string;
  source: WorkApprovalSource;
  requestType: WorkApprovalRequestType;
  status: UnifiedWorkApprovalStatus;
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
  workScheduleId: string | null;
  workSchedule: {
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    secondStartTime: string | null;
    secondEndTime: string | null;
  } | null;
  branchId: string | null;
  branch: { id: string; name: string } | null;
  branchLocationId: string | null;
  branchLocation: { id: string; name: string; branchId: string } | null;
  secondBranchId: string | null;
  secondBranch: { id: string; name: string } | null;
  secondBranchLocationId: string | null;
  secondBranchLocation: { id: string; name: string; branchId: string } | null;
  leaveTypeId: string | null;
  leaveType: { id: string; name: string; requiresDoc: boolean } | null;
  proposedCheckIn: string | null;
  proposedCheckOut: string | null;
  proposedCheckIn2: string | null;
  proposedCheckOut2: string | null;
  overtimeMinutes: number | null;
  overtimeApprovedMinutes: number | null;
  manualScheduleTimes?: ManualScheduleTimesPayload | null;
  reason: string;
  reviewNote: string | null;
  reviewedById: string | null;
  reviewedBy: { id: string; fullName: string } | null;
  reviewedAt: string | null;
  evidencePhoto: string | null;
  evidencePhotos: string[];
  hasEvidencePhoto: boolean;
  documentUrl: string | null;
  documentDownloadUrl?: string | null;
  history: UnifiedWorkApprovalHistoryItem[];
  exceptionType?: string | null;
  appliesTo?: 'CHECK_IN' | 'CHECK_OUT' | null;
  /** Mã ngắn đã kiểm tra trùng toàn nguồn (Item 1023). */
  code?: string;
  targetEmployeeId?: string | null;
  approvalItems?: UnifiedAttendanceApprovalDetailItem[];
  checkInAt?: string | null;
  checkOutAt?: string | null;
  attendanceApproval?: UnifiedAttendanceApprovalMeta | null;
  actual?: ResolvedAttendanceActualLayer | null;
  effective?: ResolvedAttendanceEffectiveLayer | null;
  appliedSources?: EffectiveAppliedSource[];
  createdAt: string;
  updatedAt: string;
}

export interface UpdateWorkApprovalRequestInput {
  // Common
  workDate?: string;
  reason?: string;
  editNote?: string | null;

  // Attendance approval specific
  exceptionType?: string;
  requestType?: string;
  workScheduleId?: string | null;
  workScheduleBranchIds?: string[] | null;
  manualScheduleTimes?: ManualScheduleTimesPayload | null;
  branchIds?: string[] | null;
  branchId?: string | null;
  branchLocationId?: string | null;
  secondBranchId?: string | null;
  secondBranchLocationId?: string | null;
  targetEmployeeId?: string | null;
  proposedCheckIn?: string | null;
  proposedCheckOut?: string | null;
  proposedCheckIn2?: string | null;
  proposedCheckOut2?: string | null;
  overtimeMinutes?: number | null;

  // Leave specific
  leaveTypeId?: string;
  startDate?: string;
  endDate?: string;
}

export interface UpdateWorkApprovalRequestResponse extends UnifiedWorkApprovalItem {
  previousId?: string | null;
  changes: WorkApprovalHistoryChange[];
  editNote: string | null;
}
