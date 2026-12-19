import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateTimesheetPeriodDto {
  @ApiProperty({ example: '2026-11-26' })
  @IsDateString()
  startDate!: string;

  @ApiProperty({ example: '2026-12-25' })
  @IsDateString()
  endDate!: string;
}

export class ReopenTimesheetPeriodDto {
  @ApiProperty({ example: 'Điều chỉnh công đã duyệt' })
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reason!: string;
}

export class TimesheetQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  employeeId?: string;
}

export interface TimesheetSafeActor {
  id: string;
  fullName: string;
  email: string;
}

export interface TimesheetSafeBranch {
  id: string;
  code: string;
  name: string;
}

export interface TimesheetSafeDepartment {
  id: string;
  code: string;
  name: string;
}

export interface TimesheetSafeLocation {
  id: string;
  code: string;
  name: string;
  address: string | null;
  branchId: string;
  branchName: string;
}

export interface TimesheetEntryPeriodSummary {
  id: string;
  startDate: string;
  endDate: string;
  month: number;
  year: number;
  status: 'DRAFT' | 'REVIEW' | 'LOCKED';
  lockedAt: string | null;
  reopenedAt: string | null;
  reopenReason: string | null;
}

export interface TimesheetEntryEmployeeSummary {
  id: string;
  employeeNo: string;
  fullName: string;
  jobTitle: string;
  workStatus: string;
  employmentType: string;
  department: TimesheetSafeDepartment | null;
}

export interface TimesheetEntryDetailEntry {
  id: string;
  periodId: string;
  employeeId: string;
  attendanceId: string | null;
  workDate: string;
  scheduledMinutes: number;
  workedMinutes: number;
  roundedWorkMinutes: number;
  workUnits: number;
  workUnitMode?: 'DAILY' | 'HOURLY';
  workUnitLabel?: 'ngày' | 'giờ';
  lateMinutes: number;
  earlyLeaveMinutes: number;
  effectiveLateMinutes?: number;
  effectiveEarlyLeaveMinutes?: number;
  latePenalty: number;
  earlyLeavePenalty?: number;
  latePenaltyWaived: boolean;
  latePenaltyWaiverNote: string | null;
  missingPunch: boolean;
  missingPunchPenalty: number;
  missingPunchPenaltyWaived: boolean;
  penaltyNote: string | null;
  manualReward: number | null;
  overtimeMinutes: number;
  overtimeApprovedMinutes: number;
  isHoliday?: boolean;
  holidayName?: string | null;
  holidayBonusPercent?: number;
  isPaidHoliday?: boolean;
  gracePoolSummary?: {
    mode: 'PER_SHIFT' | 'MONTHLY_POOL';
    poolMinutes: number;
    usedMinutes: number;
    remainingMinutes: number;
    includesEarlyLeave: boolean;
  } | null;
  sourceSnapshot: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  period: TimesheetEntryPeriodSummary;
  employee: TimesheetEntryEmployeeSummary;
  branch: TimesheetSafeBranch | null;
}

export interface TimesheetAttendanceApprovalItem {
  type: string;
  decision: string;
  note?: string;
  proposedCheckIn?: string;
  proposedCheckOut?: string;
  proposedCheckIn2?: string;
  proposedCheckOut2?: string;
  workScheduleId?: string;
  workScheduleName?: string;
  branchLocationId?: string;
  targetEmployeeId?: string;
  overtimeMinutes?: number;
  overtimeApprovedMinutes?: number;
  missingPunchPenalty?: number;
  manualLatePenalty?: number;
}

export interface TimesheetManualScheduleTimes {
  startTime: string;
  endTime: string;
  secondStartTime?: string;
  secondEndTime?: string;
}

export interface TimesheetAttendanceApprovalHistoryItem {
  id: string;
  action: string;
  detailAction: string;
  note: string | null;
  createdAt: string;
  actor: TimesheetSafeActor | null;
}

export interface TimesheetEntryDetailAttendance {
  id: string;
  employeeId: string;
  workDate: string;
  status: string;
  checkInAt: string | null;
  checkOutAt: string | null;
  checkInPhoto: string | null;
  checkOutPhoto: string | null;
  checkInLat: number | null;
  checkInLng: number | null;
  checkOutLat: number | null;
  checkOutLng: number | null;
  checkInAccuracyMeters: number | null;
  checkOutAccuracyMeters: number | null;
  checkInDistanceMeters: number | null;
  checkOutDistanceMeters: number | null;
  checkInLocationId: string | null;
  checkOutLocationId: string | null;
  checkInLocation: TimesheetSafeLocation | null;
  checkOutLocation: TimesheetSafeLocation | null;
  attendanceBranchName: string | null;
  geofenceReason: string | null;
  matchScore: number | null;
  livenessPassed: boolean;
  livenessChallenge: string | null;
  livenessPolicy: string | null;
  manualWorkScheduleId: string | null;
  manualWorkScheduleName: string | null;
  manualScheduleTimes: TimesheetManualScheduleTimes | null;
  latePenaltyWaived: boolean;
  manualLatePenalty: number | null;
  manualReward: number | null;
  missingPunchPenaltyOverride: number | null;
  approvalStatus: string;
  approvalDisplayStatus: string | null;
  exceptionType: string | null;
  approvalReasons: string[];
  approvalItems: TimesheetAttendanceApprovalItem[];
  approvalRequestNote: string | null;
  approvalReviewNote: string | null;
  approvalReviewedAt: string | null;
  approvalReviewedBy: TimesheetSafeActor | null;
  approvalEvidencePhotos: string[];
  approvalHistory: TimesheetAttendanceApprovalHistoryItem[];
  createdAt: string;
}

export interface TimesheetEntryDetailSession {
  id: string;
  attendanceId: string;
  sequence: number;
  checkInAt: string;
  checkOutAt: string | null;
  checkInLat: number | null;
  checkInLng: number | null;
  checkOutLat: number | null;
  checkOutLng: number | null;
  checkInAccuracyMeters: number | null;
  checkOutAccuracyMeters: number | null;
  checkInDistanceMeters: number | null;
  checkOutDistanceMeters: number | null;
  checkInLocationId: string | null;
  checkOutLocationId: string | null;
  checkInLocation: string | null;
  checkOutLocation: string | null;
  checkInLocationDetail: TimesheetSafeLocation | null;
  checkOutLocationDetail: TimesheetSafeLocation | null;
  attendanceBranchName: string | null;
  checkInPhoto: string | null;
  checkOutPhoto: string | null;
  checkOutUpdateCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TimesheetCorrectionApprovalRecord {
  id: string;
  action: 'CREATED' | 'UPDATED' | 'REQUESTED_MORE_INFO' | 'APPROVED' | 'REJECTED';
  actorId: string | null;
  actor: TimesheetSafeActor | null;
  note: string | null;
  snapshot: Record<string, unknown> | null;
  createdAt: string;
}

export interface TimesheetEntryDetailCorrectionRequest {
  id: string;
  employeeId: string;
  attendanceId: string | null;
  workDate: string;
  proposedCheckIn: string | null;
  proposedCheckOut: string | null;
  reason: string;
  evidencePhoto: string | null;
  evidencePhotos: string[];
  hasEvidencePhoto: boolean;
  status: 'PENDING' | 'NEEDS_MORE_INFO' | 'APPROVED' | 'REJECTED';
  reviewedById: string | null;
  reviewedBy: TimesheetSafeActor | null;
  approvedBy: TimesheetSafeActor | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  approvals: TimesheetCorrectionApprovalRecord[];
  createdAt: string;
  updatedAt: string;
}

import type {
  EffectiveAppliedSource,
  ResolvedAttendanceActualLayer,
  ResolvedAttendanceEffectiveLayer,
} from '../../attendance/effective-attendance.resolver';

export interface TimesheetEntryDetailResponse {
  timezone: string;
  workDate: string;
  entry: TimesheetEntryDetailEntry;
  attendance: TimesheetEntryDetailAttendance | null;
  sessions: TimesheetEntryDetailSession[];
  correctionRequests: TimesheetEntryDetailCorrectionRequest[];
  actual?: ResolvedAttendanceActualLayer | null;
  effective?: ResolvedAttendanceEffectiveLayer | null;
  appliedSources?: EffectiveAppliedSource[];
}
