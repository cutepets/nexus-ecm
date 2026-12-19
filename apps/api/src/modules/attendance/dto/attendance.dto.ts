import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
  AttendanceSessionSourceType,
  EffectiveAppliedSource,
  ResolvedAttendanceActualLayer,
  ResolvedAttendanceEffectiveLayer,
} from '../effective-attendance.resolver';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsInt,
  Max,
  Matches,
  Min,
  ValidateIf,
  ValidateNested,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CheckDto {
  @ApiProperty()
  @IsString()
  employeeId!: string;

  @ApiPropertyOptional({
    type: [Number],
    description: '128-d descriptor; omitted when recognition is disabled',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  embedding?: number[];

  @ApiPropertyOptional({ description: 'Anti-spoofing challenge result' })
  @IsOptional()
  @IsBoolean()
  livenessPassed?: boolean;

  @ApiProperty({
    required: false,
    enum: ['NONE', 'TURN_LEFT', 'TURN_RIGHT', 'SMILE', 'NOD'],
  })
  @IsOptional()
  @IsIn(['NONE', 'TURN_LEFT', 'TURN_RIGHT', 'SMILE', 'NOD'])
  livenessChallenge?: 'NONE' | 'TURN_LEFT' | 'TURN_RIGHT' | 'SMILE' | 'NOD';

  @ApiProperty({
    required: false,
    description: 'Short-lived signed liveness challenge',
  })
  @IsOptional()
  @IsString()
  livenessToken?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsNumber()
  lat?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsNumber()
  lng?: number;

  @ApiProperty({
    required: false,
    description: 'GPS horizontal accuracy in meters',
  })
  @IsOptional()
  @IsNumber()
  accuracyMeters?: number;

  @ApiProperty({ required: false, description: 'Base64 JPEG audit photo' })
  @IsOptional()
  @IsString()
  photo?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsObject()
  deviceInfo?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'Optional per-attempt idempotency key to prevent double-counting attendance incidents',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  attemptKey?: string;
}

export class ManualScheduleTimesDto {
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  startTime!: string;

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  endTime!: string;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  secondStartTime?: string;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  secondEndTime?: string;
}

export class CreateAttendanceApprovalRequestDto {
  @IsString()
  employeeId!: string;

  /** Work date selected from the roster; defaults to today for scanner flows. */
  @IsOptional()
  @IsDateString()
  workDate?: string;

  /** Existing daily attendance to review; keeps a historical request on its selected date. */
  @IsOptional()
  @IsString()
  attendanceId?: string;

  @IsIn(['CHECK_IN', 'CHECK_OUT', 'REVIEW'])
  action!: 'CHECK_IN' | 'CHECK_OUT' | 'REVIEW';

  @IsIn([
    'OUTSIDE_GEOFENCE',
    'WRONG_SCHEDULE',
    'FACE_UNRECOGNIZED',
    'GPS_UNAVAILABLE',
    'GPS_PERMISSION_DENIED',
    'CAMERA_PERMISSION_DENIED',
    'MISSED_PUNCH',
    'LATE_ARRIVAL',
    'OTHER',
    'OVERTIME',
  ])
  exceptionType!:
    | 'OUTSIDE_GEOFENCE'
    | 'WRONG_SCHEDULE'
    | 'FACE_UNRECOGNIZED'
    | 'GPS_UNAVAILABLE'
    | 'GPS_PERMISSION_DENIED'
    | 'CAMERA_PERMISSION_DENIED'
    | 'MISSED_PUNCH'
    | 'LATE_ARRIVAL'
    | 'OTHER'
    | 'OVERTIME';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  overtimeMinutes?: number;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ManualScheduleTimesDto)
  manualScheduleTimes?: ManualScheduleTimesDto;

  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  note!: string;

  @IsOptional()
  @IsNumber()
  lat?: number;

  @IsOptional()
  @IsNumber()
  lng?: number;

  @IsOptional()
  @IsNumber()
  accuracyMeters?: number;

  @IsOptional()
  @IsString()
  photo?: string;

  /** Images submitted as evidence, separate from the automatic audit photo. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(8_000_000, { each: true })
  evidencePhotos?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsInt({ each: true })
  @Min(0, { each: true })
  removeEvidencePhotoIndexes?: number[];

  @IsOptional()
  @IsString()
  targetEmployeeId?: string;

  @IsOptional()
  @IsString()
  branchLocationId?: string;

  @IsOptional()
  @IsString()
  workScheduleId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsString({ each: true })
  workScheduleBranchIds?: string[];

  @IsOptional()
  @IsIn(['CHECK_IN', 'CHECK_OUT'])
  appliesTo?: 'CHECK_IN' | 'CHECK_OUT';

  @IsOptional()
  @IsDateString()
  proposedCheckIn?: string;

  @IsOptional()
  @IsDateString()
  proposedCheckOut?: string;

  @IsOptional()
  @IsDateString()
  proposedCheckIn2?: string;

  @IsOptional()
  @IsDateString()
  proposedCheckOut2?: string;

  @IsOptional()
  @IsObject()
  deviceInfo?: Record<string, unknown>;
}

/** Self-service fallback after automatic face verification fails twice. */
export class CreateManualAttendanceRequestDto {
  @IsString()
  employeeId!: string;

  @IsIn(['CHECK_IN', 'CHECK_OUT'])
  action!: 'CHECK_IN' | 'CHECK_OUT';

  @IsString()
  workScheduleId!: string;

  @IsOptional()
  @IsString()
  branchLocationId?: string;

  @IsOptional()
  @IsIn([
    'GPS_UNAVAILABLE',
    'GPS_PERMISSION_DENIED',
    'OUTSIDE_GEOFENCE',
    'CAMERA_PERMISSION_DENIED',
    'FACE_UNRECOGNIZED',
    'OTHER',
  ])
  exceptionType?:
    | 'GPS_UNAVAILABLE'
    | 'GPS_PERMISSION_DENIED'
    | 'OUTSIDE_GEOFENCE'
    | 'CAMERA_PERMISSION_DENIED'
    | 'FACE_UNRECOGNIZED'
    | 'OTHER';

  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reason!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(8_000_000)
  photo?: string;

  @IsOptional()
  @IsNumber()
  lat?: number;

  @IsOptional()
  @IsNumber()
  lng?: number;

  @IsOptional()
  @IsNumber()
  accuracyMeters?: number;

  @IsOptional()
  @IsObject()
  deviceInfo?: Record<string, unknown>;
}

export class ReviewAttendanceDto {
  @IsOptional()
  @IsIn(['APPROVED', 'REJECTED', 'NEEDS_MORE_INFO'])
  decision?: 'APPROVED' | 'REJECTED' | 'NEEDS_MORE_INFO';

  @IsOptional()
  @IsBoolean()
  cancelApproval?: boolean;

  @IsOptional()
  @IsDateString()
  proposedCheckIn?: string;

  @IsOptional()
  @IsDateString()
  proposedCheckOut?: string;

  @IsOptional()
  @IsDateString()
  proposedCheckIn2?: string;

  @IsOptional()
  @IsDateString()
  proposedCheckOut2?: string;

  @IsOptional()
  @IsString()
  workScheduleId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsString({ each: true })
  workScheduleBranchIds?: string[];

  @IsOptional()
  @IsString()
  branchLocationId?: string;

  @IsOptional()
  @IsString()
  targetEmployeeId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  overtimeApprovedMinutes?: number;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ManualScheduleTimesDto)
  manualScheduleTimes?: ManualScheduleTimesDto;

  @IsOptional()
  @IsNumber()
  missingPunchPenalty?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class UpdateAttendanceSessionDto {
  @IsOptional()
  @IsDateString()
  checkInAt?: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsDateString()
  checkOutAt?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  checkInLocationId?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  checkOutLocationId?: string | null;
}

export class CreateAttendanceSessionDto {
  @IsDateString()
  checkInAt!: string;

  @IsOptional()
  @IsDateString()
  checkOutAt?: string;

  @IsOptional()
  @IsString()
  checkInLocationId?: string;

  @IsOptional()
  @IsString()
  checkOutLocationId?: string;
}

export class UpdateAttendanceAdjustmentDto {
  @IsOptional()
  @IsString()
  workScheduleId?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ManualScheduleTimesDto)
  manualScheduleTimes?: ManualScheduleTimesDto;

  @IsOptional()
  @IsNumber()
  latePenalty?: number;

  @IsOptional()
  @IsBoolean()
  latePenaltyWaived?: boolean;

  @IsOptional()
  @IsNumber()
  reward?: number;
}

export const ATTENDANCE_CORRECTION_TYPE_VALUES = [
  'MISSED_PUNCH',
  'LATE_ARRIVAL',
  'EARLY_LEAVE',
  'OVERTIME',
  'SCHEDULE_CHANGE',
] as const;

export type AttendanceCorrectionTypeDtoValue = (typeof ATTENDANCE_CORRECTION_TYPE_VALUES)[number];

export const ATTENDANCE_EXCEPTION_APPROVAL_TYPE_VALUES = [
  'WRONG_SCHEDULE',
  'GPS_UNAVAILABLE',
  'GPS_PERMISSION_DENIED',
  'OUTSIDE_GEOFENCE',
  'CAMERA_PERMISSION_DENIED',
  'FACE_UNRECOGNIZED',
  'MANUAL_ATTENDANCE',
  'OTHER',
] as const;

export const ATTENDANCE_INCIDENT_TYPE_VALUES = [
  'GPS_UNAVAILABLE',
  'GPS_PERMISSION_DENIED',
  'OUTSIDE_GEOFENCE',
  'CAMERA_PERMISSION_DENIED',
  'FACE_UNRECOGNIZED',
  'OTHER',
] as const;

export type AttendanceIncidentTypeDtoValue = (typeof ATTENDANCE_INCIDENT_TYPE_VALUES)[number];

export const ATTENDANCE_INCIDENT_THRESHOLD = 3;

export const ATTENDANCE_INCIDENT_LABELS: Record<AttendanceIncidentTypeDtoValue, string> = {
  GPS_UNAVAILABLE: 'Lỗi GPS',
  GPS_PERMISSION_DENIED: 'Chưa cấp quyền GPS',
  OUTSIDE_GEOFENCE: 'Ngoài điểm chấm công',
  CAMERA_PERMISSION_DENIED: 'Không cấp quyền camera',
  FACE_UNRECOGNIZED: 'Lỗi nhận diện khuôn mặt',
  OTHER: 'Sự cố chấm công khác',
};

export function isAttendanceIncidentTypeValue(
  value: string,
): value is AttendanceIncidentTypeDtoValue {
  return (ATTENDANCE_INCIDENT_TYPE_VALUES as readonly string[]).includes(value);
}

export type AttendanceIncidentAppliesToDtoValue = 'CHECK_IN' | 'CHECK_OUT';

export interface AttendanceIncidentPrefill {
  source: 'ATTENDANCE';
  requestType: AttendanceIncidentTypeDtoValue;
  incidentType: AttendanceIncidentTypeDtoValue;
  incidentLabel: string;
  workDate: string;
  appliesTo: AttendanceIncidentAppliesToDtoValue;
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
  incidentType: AttendanceIncidentTypeDtoValue;
  incidentLabel: string;
  workDate: string;
  appliesTo: AttendanceIncidentAppliesToDtoValue;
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
  eligibleIncidentTypes: AttendanceIncidentTypeDtoValue[];
}

export class RecordAttendanceIncidentDto {
  @ApiProperty({ enum: ATTENDANCE_INCIDENT_TYPE_VALUES })
  @IsIn(ATTENDANCE_INCIDENT_TYPE_VALUES)
  incidentType!: AttendanceIncidentTypeDtoValue;

  @ApiPropertyOptional({ enum: ['CHECK_IN', 'CHECK_OUT'] })
  @IsOptional()
  @IsIn(['CHECK_IN', 'CHECK_OUT'])
  appliesTo?: AttendanceIncidentAppliesToDtoValue;

  @ApiPropertyOptional({
    description:
      'Per-attempt idempotency key (e.g. UUID) to prevent double-counting retries/double-clicks',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  attemptKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branchLocationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  workScheduleId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  distanceMeters?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  radiusMeters?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  errorMessage?: string;
}

export class AttendanceIncidentStatusQueryDto {
  @ApiPropertyOptional({ example: '2026-12-05' })
  @IsOptional()
  @IsDateString()
  workDate?: string;

  @ApiPropertyOptional({ enum: ATTENDANCE_INCIDENT_TYPE_VALUES })
  @IsOptional()
  @IsIn(ATTENDANCE_INCIDENT_TYPE_VALUES)
  incidentType?: AttendanceIncidentTypeDtoValue;
}

export const CREATE_WORK_APPROVAL_REQUEST_TYPE_VALUES = [
  ...ATTENDANCE_CORRECTION_TYPE_VALUES,
  'LEAVE',
  ...ATTENDANCE_INCIDENT_TYPE_VALUES,
] as const;

export type CreateWorkApprovalRequestTypeDtoValue =
  (typeof CREATE_WORK_APPROVAL_REQUEST_TYPE_VALUES)[number];

export const WORK_APPROVAL_REQUEST_TYPE_VALUES = [
  ...ATTENDANCE_CORRECTION_TYPE_VALUES,
  'LEAVE',
  ...ATTENDANCE_EXCEPTION_APPROVAL_TYPE_VALUES,
] as const;

export type WorkApprovalRequestTypeDtoValue = (typeof WORK_APPROVAL_REQUEST_TYPE_VALUES)[number];

export const WORK_APPROVAL_SOURCE_VALUES = ['CORRECTION', 'LEAVE', 'ATTENDANCE'] as const;

export type WorkApprovalSourceDtoValue = (typeof WORK_APPROVAL_SOURCE_VALUES)[number];

export const WORK_APPROVAL_CATEGORY_VALUES = [
  'LEAVE',
  'MISSED_PUNCH',
  'SCHEDULE_CHANGE',
  'LATE_EARLY',
  'OVERTIME',
  'INCIDENT',
  'OTHER',
] as const;

export type WorkApprovalCategoryDtoValue = (typeof WORK_APPROVAL_CATEGORY_VALUES)[number];

export const WORK_APPROVAL_STATUS_VALUES = [
  'PENDING',
  'NEEDS_MORE_INFO',
  'APPROVED',
  'REJECTED',
  'WITHDRAWN',
] as const;

export type UnifiedWorkApprovalStatus = (typeof WORK_APPROVAL_STATUS_VALUES)[number];

export type WorkApprovalViewModeDtoValue = 'all' | 'mine' | 'actionable';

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
  manualScheduleTimes?: {
    startTime: string;
    endTime: string;
    secondStartTime?: string | null;
    secondEndTime?: string | null;
  } | null;
  missingPunchPenalty?: number | null;
  fromCorrectionId?: string | null;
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
  manualScheduleTimes?: {
    startTime: string;
    endTime: string;
    secondStartTime?: string | null;
    secondEndTime?: string | null;
  } | null;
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
  source: WorkApprovalSourceDtoValue;
  requestType: WorkApprovalRequestTypeDtoValue;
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
  manualScheduleTimes?: {
    startTime: string;
    endTime: string;
    secondStartTime?: string | null;
    secondEndTime?: string | null;
  } | null;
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

export class CreateAttendanceCorrectionDto {
  @ApiPropertyOptional({
    enum: ATTENDANCE_CORRECTION_TYPE_VALUES,
    default: 'MISSED_PUNCH',
  })
  @IsOptional()
  @IsIn(ATTENDANCE_CORRECTION_TYPE_VALUES)
  requestType?: AttendanceCorrectionTypeDtoValue;

  @ApiPropertyOptional({
    description: 'Optional employeeId (privileged users may submit on behalf of an employee)',
  })
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional({
    description: 'Existing attendanceId; if omitted, workDate is required',
  })
  @IsOptional()
  @IsString()
  attendanceId?: string;

  @ApiPropertyOptional({ example: '2026-12-05' })
  @IsOptional()
  @IsDateString()
  workDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  workScheduleId?: string;

  @ApiPropertyOptional({
    description: 'Primary / session-1 branch ID (any active branch allowed for cross-branch work)',
  })
  @IsOptional()
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({ description: 'Optional explicit branch location ID for session 1' })
  @IsOptional()
  @IsString()
  branchLocationId?: string;

  @ApiPropertyOptional({
    description: 'Optional session-2 branch ID when split-shift is worked at a different branch',
  })
  @IsOptional()
  @IsString()
  secondBranchId?: string;

  @ApiPropertyOptional({ description: 'Optional explicit branch location ID for session 2' })
  @IsOptional()
  @IsString()
  secondBranchLocationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckIn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckOut?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckIn2?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckOut2?: string;

  @ApiPropertyOptional({
    description: 'Alias for proposedCheckIn when requestType is LATE_ARRIVAL',
  })
  @IsOptional()
  @IsDateString()
  lateArrivalTime?: string;

  @ApiPropertyOptional({ description: 'Requested overtime minutes (for OVERTIME)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  overtimeMinutes?: number;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ManualScheduleTimesDto)
  manualScheduleTimes?: ManualScheduleTimesDto;

  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reason!: string;

  @ApiPropertyOptional({ description: 'Legacy single base64 evidence photo' })
  @IsOptional()
  @IsString()
  @MaxLength(8_000_000)
  evidencePhoto?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Up to 5 base64 evidence photos',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(8_000_000, { each: true })
  evidencePhotos?: string[];
}

export class UpdateAttendanceCorrectionDto {
  @ApiPropertyOptional({ enum: ATTENDANCE_CORRECTION_TYPE_VALUES })
  @IsOptional()
  @IsIn(ATTENDANCE_CORRECTION_TYPE_VALUES)
  requestType?: AttendanceCorrectionTypeDtoValue;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  workScheduleId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branchId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branchLocationId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  secondBranchId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  secondBranchLocationId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckIn?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckOut?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckIn2?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckOut2?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  lateArrivalTime?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  overtimeMinutes?: number | null;

  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(8_000_000)
  evidencePhoto?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(8_000_000, { each: true })
  evidencePhotos?: string[];

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsInt({ each: true })
  @Min(0, { each: true })
  removeEvidencePhotoIndexes?: number[];
}

export class ReviewAttendanceCorrectionDto {
  @IsIn(['APPROVED', 'REJECTED', 'NEEDS_MORE_INFO', 'CANCEL_APPROVAL'])
  decision!: 'APPROVED' | 'REJECTED' | 'NEEDS_MORE_INFO' | 'CANCEL_APPROVAL';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @ApiPropertyOptional({
    description: 'Optional approved overtime minutes override for OVERTIME requests',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  overtimeApprovedMinutes?: number;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ManualScheduleTimesDto)
  manualScheduleTimes?: ManualScheduleTimesDto;
}

export class AttendanceCorrectionQueryDto {
  @ApiPropertyOptional({
    enum: ['PENDING', 'NEEDS_MORE_INFO', 'APPROVED', 'REJECTED'],
  })
  @IsOptional()
  @IsIn(['PENDING', 'NEEDS_MORE_INFO', 'APPROVED', 'REJECTED'])
  status?: 'PENDING' | 'NEEDS_MORE_INFO' | 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional({ enum: ATTENDANCE_CORRECTION_TYPE_VALUES })
  @IsOptional()
  @IsIn(ATTENDANCE_CORRECTION_TYPE_VALUES)
  requestType?: AttendanceCorrectionTypeDtoValue;

  @ApiPropertyOptional({ description: 'Employee ID or comma-separated employee IDs' })
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ description: 'Search by employee name, employeeNo, or reason' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    description: 'Set true to include LeaveRequest rows in unified format',
  })
  @IsOptional()
  @IsIn(['true', 'false', '1', '0'])
  includeLeave?: 'true' | 'false' | '1' | '0';
}

export class WorkApprovalQueryDto {
  @ApiPropertyOptional({
    description: 'Source or comma-separated sources (CORRECTION, LEAVE, ATTENDANCE)',
  })
  @IsOptional()
  @IsString()
  source?: string;

  @ApiPropertyOptional({
    description:
      'Status or comma-separated statuses (PENDING, NEEDS_MORE_INFO, APPROVED, REJECTED, WITHDRAWN)',
  })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({
    description: 'Request type or comma-separated request types',
  })
  @IsOptional()
  @IsString()
  requestType?: string;

  @ApiPropertyOptional({
    description:
      'Category or comma-separated categories (LEAVE, MISSED_PUNCH, SCHEDULE_CHANGE, LATE_EARLY, OVERTIME, INCIDENT, OTHER)',
  })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ description: 'Employee ID or comma-separated employee IDs' })
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ description: 'Search by employee name, employeeNo, or reason' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    description: 'Set true/1 to restrict results strictly to currentUser.employeeId',
  })
  @IsOptional()
  @IsIn(['true', 'false', '1', '0'])
  mine?: 'true' | 'false' | '1' | '0';

  @ApiPropertyOptional({
    enum: ['all', 'mine', 'actionable'],
    description: 'View mode: all | mine | actionable',
  })
  @IsOptional()
  @IsIn(['all', 'mine', 'actionable'])
  view?: WorkApprovalViewModeDtoValue;

  @ApiPropertyOptional({
    description:
      'Set true/1 to return WorkApprovalListResponse ({ items, total, page, pageSize, totalPages, countsByStatus })',
  })
  @IsOptional()
  @IsIn(['true', 'false', '1', '0'])
  includeMeta?: 'true' | 'false' | '1' | '0';

  @ApiPropertyOptional({ description: 'Page number (1-based); triggers meta response' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ description: 'Items per page (1-200); triggers meta response' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

export class CreateWorkApprovalRequestDto {
  @ApiProperty({ enum: CREATE_WORK_APPROVAL_REQUEST_TYPE_VALUES })
  @IsIn(CREATE_WORK_APPROVAL_REQUEST_TYPE_VALUES)
  requestType!: CreateWorkApprovalRequestTypeDtoValue;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  attendanceId?: string;

  @ApiPropertyOptional({ example: '2026-12-05' })
  @IsOptional()
  @IsDateString()
  workDate?: string;

  // ---- Leave-specific fields (when requestType === "LEAVE") ----
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  leaveTypeId?: string;

  @ApiPropertyOptional({ example: '2026-12-06' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-12-07' })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  documentUrl?: string;

  // ---- Attendance correction / exception fields ----
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  workScheduleId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branchLocationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  secondBranchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  secondBranchLocationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckIn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckOut?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckIn2?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckOut2?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  lateArrivalTime?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  overtimeMinutes?: number;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ManualScheduleTimesDto)
  manualScheduleTimes?: ManualScheduleTimesDto;

  @ApiPropertyOptional({ enum: ['CHECK_IN', 'CHECK_OUT'] })
  @IsOptional()
  @IsIn(['CHECK_IN', 'CHECK_OUT'])
  appliesTo?: AttendanceIncidentAppliesToDtoValue;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  targetEmployeeId?: string;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(8_000_000)
  evidencePhoto?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(8_000_000, { each: true })
  evidencePhotos?: string[];
}

export class ReviewWorkApprovalRequestDto {
  @IsIn(['APPROVED', 'REJECTED', 'NEEDS_MORE_INFO', 'CANCEL_APPROVAL'])
  decision!: 'APPROVED' | 'REJECTED' | 'NEEDS_MORE_INFO' | 'CANCEL_APPROVAL';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  overtimeApprovedMinutes?: number;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ManualScheduleTimesDto)
  manualScheduleTimes?: ManualScheduleTimesDto;
}

export const MANAGER_EDIT_ATTENDANCE_EXCEPTION_TYPE_VALUES = [
  'WRONG_SCHEDULE',
  'MISSED_PUNCH',
  'LATE_ARRIVAL',
  'OVERTIME',
  'OUTSIDE_GEOFENCE',
  'GPS_UNAVAILABLE',
  'GPS_PERMISSION_DENIED',
  'CAMERA_PERMISSION_DENIED',
  'FACE_UNRECOGNIZED',
  'MANUAL_ATTENDANCE',
  'OTHER',
] as const;

export type ManagerEditAttendanceExceptionTypeValue =
  (typeof MANAGER_EDIT_ATTENDANCE_EXCEPTION_TYPE_VALUES)[number];

export class UpdateWorkApprovalRequestDto {
  @ApiPropertyOptional({
    enum: MANAGER_EDIT_ATTENDANCE_EXCEPTION_TYPE_VALUES,
    description: 'Exception type for ATTENDANCE source',
  })
  @IsOptional()
  @IsIn(MANAGER_EDIT_ATTENDANCE_EXCEPTION_TYPE_VALUES)
  exceptionType?: ManagerEditAttendanceExceptionTypeValue;

  @ApiPropertyOptional({
    description:
      'Request type for CORRECTION source (or alias for exceptionType on ATTENDANCE source)',
  })
  @IsOptional()
  @IsString()
  requestType?: string;

  @ApiPropertyOptional({ example: '2026-12-06' })
  @IsOptional()
  @IsDateString()
  workDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  workScheduleId?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsString({ each: true })
  workScheduleBranchIds?: string[] | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsString({ each: true })
  branchIds?: string[] | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branchId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  branchLocationId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  secondBranchId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  secondBranchLocationId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  targetEmployeeId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckIn?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckOut?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckIn2?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  proposedCheckOut2?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  overtimeMinutes?: number | null;

  @ApiPropertyOptional({ type: () => ManualScheduleTimesDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ManualScheduleTimesDto)
  manualScheduleTimes?: ManualScheduleTimesDto | null;

  // ---- Leave specific ----
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  leaveTypeId?: string;

  @ApiPropertyOptional({ example: '2026-12-10' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-12-11' })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @ApiPropertyOptional({ description: 'Alias for reason on ATTENDANCE source' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @ApiPropertyOptional({ description: 'Optional manager edit note recorded in timeline' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  editNote?: string | null;
}

export interface UpdateWorkApprovalRequestResponse extends UnifiedWorkApprovalItem {
  previousId?: string | null;
  changes: WorkApprovalHistoryChange[];
  editNote: string | null;
}

export class AttendanceQueryDto {
  @ApiProperty({ required: false, description: 'ISO date, defaults to today' })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  branchId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsIn(['APPROVED', 'PENDING', 'REJECTED'])
  approvalStatus?: 'APPROVED' | 'PENDING' | 'REJECTED';

  @ApiPropertyOptional({
    description: 'Set true/1 to filter attendance records flagged with a rooted device',
  })
  @IsOptional()
  @IsIn(['true', 'false', '1', '0'])
  rootedOnly?: 'true' | 'false' | '1' | '0';
}
