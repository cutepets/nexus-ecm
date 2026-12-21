import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@nexus/database';
import ExcelJS from 'exceljs';
import { PrismaService } from '../../core/prisma/prisma.service';
import { StorageService } from '../../core/storage/storage.service';
import { AuditService, type AuditContext } from '../../core/audit/audit.service';
import { ArcFaceService } from './arcface.service';
import { FaceService } from './face.service';
import { ScheduleResolverService } from './schedule-resolver.service';
import { WorkRosterService } from './work-roster.service';
import { NotificationService } from '../../core/notification/notification.service';
import { PayslipSyncService } from '../payroll/payslips/payslip-sync.service';
import {
  assertNotMockLocation,
  extractDeviceSecurity,
  mergeAttendanceDeviceInfo,
} from './attendance-device-security.util';
import {
  applyPerShiftGrace,
  computePenaltyAmount,
  defaultEmploymentTypePolicy,
  type ResolvedEmploymentTypePolicy,
  serializeEmploymentTypePolicyRecord,
} from '../payroll/payslips/attendance-policy.util';
import {
  ATTENDANCE_CORRECTION_TYPE_VALUES,
  ATTENDANCE_INCIDENT_LABELS,
  ATTENDANCE_INCIDENT_THRESHOLD,
  type AttendanceCorrectionQueryDto,
  type AttendanceCorrectionTypeDtoValue,
  type AttendanceIncidentAppliesToDtoValue,
  type AttendanceIncidentPrefill,
  type AttendanceIncidentState,
  type AttendanceIncidentStatusQueryDto,
  type AttendanceIncidentStatusResponse,
  type AttendanceIncidentTypeDtoValue,
  type CheckDto,
  type CreateAttendanceSessionDto,
  type AttendanceQueryDto,
  type CreateAttendanceApprovalRequestDto,
  type CreateAttendanceCorrectionDto,
  type CreateManualAttendanceRequestDto,
  isAttendanceIncidentTypeValue,
  MANAGER_EDIT_ATTENDANCE_EXCEPTION_TYPE_VALUES,
  type ManualAttendanceSuggestion,
  type RecordAttendanceIncidentDto,
  type ReviewAttendanceCorrectionDto,
  type ReviewAttendanceDto,
  type UnifiedAttendanceApprovalDetailItem,
  type UnifiedAttendanceApprovalMeta,
  type UnifiedWorkApprovalItem,
  type UnifiedWorkApprovalStatus,
  type UpdateAttendanceCorrectionDto,
  type UpdateAttendanceAdjustmentDto,
  type UpdateAttendanceSessionDto,
  type UpdateWorkApprovalRequestDto,
  WORK_APPROVAL_CATEGORY_VALUES,
  WORK_APPROVAL_REQUEST_TYPE_VALUES,
  WORK_APPROVAL_SOURCE_VALUES,
  WORK_APPROVAL_STATUS_VALUES,
  type WorkApprovalCategoryDtoValue,
  type WorkApprovalCountsByStatus,
  type WorkApprovalHistoryChange,
  type WorkApprovalListResponse,
  type WorkApprovalQueryDto,
  type WorkApprovalRequestTypeDtoValue,
  type WorkApprovalSourceDtoValue,
} from './dto/attendance.dto';
import { distanceToConfidence, minDistance } from './embedding.util';
import {
  EffectiveAttendanceResolver,
  type ResolvedAttendanceDay,
} from './effective-attendance.resolver';
import {
  type AttendanceStatusFlag,
  evaluateAttendanceStatusFlags,
  matchSessionsToShiftSegments,
  resolveShiftSegmentsForWorkDate,
  type ShiftScheduleInput,
} from './attendance-status.util';
import { haversineMeters } from './geofence';
import {
  isoDateInTimeZone,
  minutesInTimeZone,
  monthStartInTimeZone,
  resolveSafeTimezone,
  workDateFromIsoDate,
  workDateInTimeZone,
  zonedDateParts,
  zonedDateTimeToUtc,
} from '../../common/utils/company-time';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

type LivenessPolicy = 'NONE' | 'TURN_HEAD' | 'RANDOM' | 'SMILE' | 'NOD';
type IssuedLivenessChallenge = Exclude<CheckDto['livenessChallenge'], 'NONE' | undefined>;

type AttendanceIncidentErrorDetail = {
  errorMessage?: string | null;
  distanceMeters?: number | null;
  radiusMeters?: number | null;
  locationName?: string | null;
  branchName?: string | null;
  recentAttemptKeys: string[];
};

const INCIDENT_DEDUP_WINDOW_MS = 1200;
const INCIDENT_MAX_RECENT_ATTEMPT_KEYS = 20;

function parseIncidentErrorDetail(raw: unknown): AttendanceIncidentErrorDetail {
  if (!raw || typeof raw !== 'object') {
    return { recentAttemptKeys: [] };
  }
  const obj = raw as Record<string, unknown>;
  const recentAttemptKeys = Array.isArray(obj.recentAttemptKeys)
    ? obj.recentAttemptKeys.filter(
        (item): item is string => typeof item === 'string' && item.length > 0,
      )
    : [];
  return {
    errorMessage: typeof obj.errorMessage === 'string' ? obj.errorMessage : null,
    distanceMeters:
      typeof obj.distanceMeters === 'number' && Number.isFinite(obj.distanceMeters)
        ? obj.distanceMeters
        : null,
    radiusMeters:
      typeof obj.radiusMeters === 'number' && Number.isFinite(obj.radiusMeters)
        ? obj.radiusMeters
        : null,
    locationName: typeof obj.locationName === 'string' ? obj.locationName : null,
    branchName: typeof obj.branchName === 'string' ? obj.branchName : null,
    recentAttemptKeys,
  };
}

type AttendanceApprovalUpdate = {
  reviewState?: 'NEEDS_MORE_INFO';
  items?: Array<{
    type: string;
    decision: 'PENDING' | 'APPROVED' | 'REJECTED';
    note?: string;
    proposedCheckIn?: string;
    proposedCheckOut?: string;
    proposedCheckIn2?: string;
    proposedCheckOut2?: string;
    workScheduleId?: string;
    workScheduleName?: string;
    workScheduleBranchIds?: string[];
    branchLocationId?: string;
    targetEmployeeId?: string;
    overtimeMinutes?: number;
    overtimeApprovedMinutes?: number;
    manualScheduleTimes?: {
      startTime: string;
      endTime: string;
      secondStartTime?: string;
      secondEndTime?: string;
    };
    missingPunchPenalty?: number;
    fromCorrectionId?: string;
    source?: 'CORRECTION' | 'ATTENDANCE';
  }>;
  targetEmployeeId?: string;
  branchLocationId?: string;
  workScheduleId?: string;
  workScheduleBranchIds?: string[];
  appliesTo?: 'CHECK_IN' | 'CHECK_OUT';
  proposedCheckIn?: string;
  proposedCheckOut?: string;
  proposedCheckIn2?: string;
  proposedCheckOut2?: string;
  overtimeMinutes?: number;
  manualLatePenalty?: number;
  latePenaltyWaived?: boolean;
  earlyLeavePenaltyWaived?: boolean;
  manualReward?: number;
  manualScheduleTimes?: {
    startTime: string;
    endTime: string;
    secondStartTime?: string;
    secondEndTime?: string;
  };
};

const CORRECTION_REQUEST_INCLUDE = {
  employee: {
    select: {
      id: true,
      employeeNo: true,
      fullName: true,
      primaryBranchId: true,
    },
  },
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
  branch: { select: { id: true, name: true } },
  branchLocation: { select: { id: true, name: true, branchId: true } },
  secondBranch: { select: { id: true, name: true } },
  secondBranchLocation: { select: { id: true, name: true, branchId: true } },
  reviewedBy: { select: { id: true, fullName: true } },
  history: { orderBy: { createdAt: 'asc' as const } },
} as const;

type CorrectionRequestRaw = {
  id: string;
  employeeId: string;
  attendanceId: string | null;
  requestType?: AttendanceCorrectionTypeDtoValue | null;
  workDate: Date;
  workScheduleId?: string | null;
  branchId?: string | null;
  branchLocationId?: string | null;
  secondBranchId?: string | null;
  secondBranchLocationId?: string | null;
  proposedCheckIn: Date | null;
  proposedCheckOut: Date | null;
  proposedCheckIn2?: Date | null;
  proposedCheckOut2?: Date | null;
  overtimeMinutes?: number | null;
  overtimeApprovedMinutes?: number | null;
  reason: string;
  evidencePhotoUrl?: string | null;
  evidencePhotoUrls?: string[];
  status: 'PENDING' | 'NEEDS_MORE_INFO' | 'APPROVED' | 'REJECTED';
  reviewedById: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  createdAt: Date;
  updatedAt: Date;
  employee?: {
    id: string;
    employeeNo: string;
    fullName: string;
    primaryBranchId?: string | null;
  } | null;
  workSchedule?: {
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    secondStartTime: string | null;
    secondEndTime: string | null;
  } | null;
  branch?: { id: string; name: string } | null;
  branchLocation?: { id: string; name: string; branchId: string } | null;
  secondBranch?: { id: string; name: string } | null;
  secondBranchLocation?: { id: string; name: string; branchId: string } | null;
  reviewedBy?: { id: string; fullName: string } | null;
  history?: Array<{
    id: string;
    action: string;
    actorId?: string | null;
    actorName?: string | null;
    note?: string | null;
    snapshot?: unknown;
    createdAt: Date;
  }>;
};

const CORRECTION_TYPE_VI_LABEL: Record<string, string> = {
  MISSED_PUNCH: 'Bù công',
  LATE_ARRIVAL: 'Xin đi muộn',
  EARLY_LEAVE: 'Xin về sớm',
  OVERTIME: 'Làm thêm giờ',
  SCHEDULE_CHANGE: 'Đổi / bổ sung ca',
};

const ATTENDANCE_EXCEPTION_VI_LABEL: Record<string, string> = {
  WRONG_SCHEDULE: 'Đổi / bổ sung ca',
  MISSED_PUNCH: 'Quên chấm công',
  LATE_ARRIVAL: 'Xin đi muộn',
  OVERTIME: 'Làm thêm giờ',
  OUTSIDE_GEOFENCE: 'Ngoài điểm chấm công',
  GPS_UNAVAILABLE: 'Lỗi GPS',
  GPS_PERMISSION_DENIED: 'Chưa cấp quyền GPS',
  CAMERA_PERMISSION_DENIED: 'Không cấp quyền camera',
  FACE_UNRECOGNIZED: 'Lỗi nhận diện',
  MANUAL_ATTENDANCE: 'Chấm công thủ công',
  OTHER: 'Lý do khác',
};

const IN_OUT_PROPOSABLE_ATTENDANCE_TYPES = new Set<string>([
  'MISSED_PUNCH',
  'GPS_UNAVAILABLE',
  'GPS_PERMISSION_DENIED',
  'OUTSIDE_GEOFENCE',
  'CAMERA_PERMISSION_DENIED',
  'FACE_UNRECOGNIZED',
  'MANUAL_ATTENDANCE',
]);

function isInOutPunchProposableType(type: string): boolean {
  return IN_OUT_PROPOSABLE_ATTENDANCE_TYPES.has(type);
}

function formatVnDateIso(isoDate: string): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  return y && m && d ? `${d}/${m}/${y}` : isoDate;
}

function formatTimeInTz(value: Date | string | null | undefined, timeZone: string): string {
  if (!value) return '';
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return '';
  const { hour, minute } = zonedDateParts(dt, timeZone);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function formatShiftRangeText(inTime: string, outTime: string): string | null {
  if (!inTime && !outTime) return null;
  return `${inTime || '—'} – ${outTime || '—'}`;
}

function rebaseDateTimeToWorkDate(at: Date, nextIsoDate: string, timeZone: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(nextIsoDate.slice(0, 10));
  if (!match) return at;
  const { hour, minute } = zonedDateParts(at, timeZone);
  return zonedDateTimeToUtc(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    hour,
    minute,
    timeZone,
  );
}

function parseHistoryChangeMeta(raw: unknown): {
  editedByManager: boolean;
  editNote: string | null;
  changes: WorkApprovalHistoryChange[];
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { editedByManager: false, editNote: null, changes: [] };
  }
  const obj = raw as Record<string, unknown>;
  const editedByManager = obj.editedByManager === true;
  const editNote =
    typeof obj.editNote === 'string' && obj.editNote.trim() ? obj.editNote.trim() : null;
  const changes: WorkApprovalHistoryChange[] = Array.isArray(obj.changes)
    ? obj.changes
        .filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === 'object'),
        )
        .map((item) => ({
          field: String(item.field ?? ''),
          label: String(item.label ?? item.field ?? ''),
          before: item.before === null || item.before === undefined ? null : String(item.before),
          after: item.after === null || item.after === undefined ? null : String(item.after),
        }))
        .filter((item) => item.field.length > 0)
    : [];
  return { editedByManager, editNote, changes };
}

export function parseWorkApprovalCsv<T extends string>(
  raw: string | undefined,
  allowed: readonly T[],
  fieldName: string,
): T[] {
  if (!raw || !raw.trim()) return [];
  const allowedSet = new Set<string>(allowed);
  const values: T[] = [];
  for (const part of raw.split(',')) {
    const normalized = part.trim().toUpperCase();
    if (!normalized) continue;
    if (!allowedSet.has(normalized)) {
      throw new BadRequestException(`Giá trị ${fieldName} không hợp lệ: ${normalized}`);
    }
    if (!values.includes(normalized as T)) {
      values.push(normalized as T);
    }
  }
  return values;
}

export function workApprovalCategoryForType(requestType: string): WorkApprovalCategoryDtoValue {
  switch (requestType) {
    case 'LEAVE':
      return 'LEAVE';
    case 'MISSED_PUNCH':
      return 'MISSED_PUNCH';
    case 'SCHEDULE_CHANGE':
    case 'WRONG_SCHEDULE':
      return 'SCHEDULE_CHANGE';
    case 'LATE_ARRIVAL':
    case 'EARLY_LEAVE':
      return 'LATE_EARLY';
    case 'OVERTIME':
      return 'OVERTIME';
    case 'GPS_UNAVAILABLE':
    case 'GPS_PERMISSION_DENIED':
    case 'OUTSIDE_GEOFENCE':
    case 'CAMERA_PERMISSION_DENIED':
    case 'FACE_UNRECOGNIZED':
    case 'MANUAL_ATTENDANCE':
      return 'INCIDENT';
    default:
      return 'OTHER';
  }
}

function isValidEvidenceImageValue(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true;
  const dataUriMatch = /^data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/.exec(trimmed);
  if (dataUriMatch) {
    return dataUriMatch[1].replace(/\s+/g, '').length >= 1;
  }
  return false;
}

// Item 1023: giữ đồng bộ với formatWorkApprovalCode trong packages/shared (API không phụ thuộc @nexus/shared).
type WorkApprovalCodeSource = 'ATTENDANCE' | 'CORRECTION' | 'LEAVE';
export const WORK_APPROVAL_CODE_MIN_LENGTH = 8;
const WORK_APPROVAL_CODE_PREFIX: Record<WorkApprovalCodeSource, string> = {
  ATTENDANCE: 'CC',
  CORRECTION: 'DC',
  LEAVE: 'NP',
};
export function formatWorkApprovalCode(
  source: WorkApprovalCodeSource,
  id: string,
  length: number = WORK_APPROVAL_CODE_MIN_LENGTH,
): string {
  return `${WORK_APPROVAL_CODE_PREFIX[source]}-${id.slice(-length).toUpperCase()}`;
}

@Injectable()
export class AttendanceService {
  private readonly logger = new Logger(AttendanceService.name);
  private readonly fallbackFaceMatchThreshold = 0.55;
  private readonly usedLivenessNonces = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly face: FaceService,
    private readonly scheduleResolver: ScheduleResolverService,
    private readonly workRoster: WorkRosterService,
    private readonly notifications: NotificationService,
    @Optional() private readonly payslipSync?: PayslipSyncService,
    @Optional() private readonly arcface?: ArcFaceService,
    @Optional() private readonly effectiveResolver?: EffectiveAttendanceResolver,
  ) {}

  private getEffectiveResolver(): EffectiveAttendanceResolver {
    return this.effectiveResolver ?? new EffectiveAttendanceResolver(this.prisma);
  }

  private async storeEvidencePhoto(folder: string, photo: string): Promise<string> {
    const trimmed = photo.trim();
    if (/^https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
    return this.storage.putBase64Image(folder, trimmed);
  }

  async checkIn(dto: CheckDto, ctx: AuditContext) {
    assertNotMockLocation(dto.deviceInfo);
    const recognitionEnabled = await this.faceRecognitionEnabled();
    if (!recognitionEnabled && !dto.photo)
      throw new BadRequestException('Cần ảnh chấm công để quản lý kiểm tra thủ công');
    const { employee, matchScore } = recognitionEnabled
      ? await this.verify(dto, 'CHECK_IN')
      : await this.employeeForManualReview(dto.employeeId);
    const livenessPolicy = recognitionEnabled ? await this.livenessPolicy() : 'NONE';
    if (recognitionEnabled)
      await this.assertLiveness(dto, livenessPolicy, ctx.actorId ?? '', employee.id, 'CHECK_IN');

    const now = new Date();
    const timezone = await this.companyTimezone();
    const workDate = workDateInTimeZone(now, timezone);
    const geofence = await this.resolveGeofence(employee.id, dto, 'CHECK_IN');
    const status = await this.deriveStatus(employee.id, workDate, now, timezone);
    const photoUrl = dto.photo
      ? await this.storage.putBase64Image(`attendance/${employee.id}/in`, dto.photo)
      : undefined;

    const existing = await this.prisma.attendance.findUnique({
      where: { employeeId_workDate: { employeeId: employee.id, workDate } },
      include: {
        sessions: { orderBy: { sequence: 'desc' }, take: 1 },
        _count: { select: { sessions: true } },
      },
    });
    if (existing?.sessions[0] && !existing.sessions[0].checkOutAt)
      throw new BadRequestException('Bạn đang có một phiên chấm công chưa chấm ra');
    if (existing && existing._count.sessions >= 2)
      throw new BadRequestException('Mỗi ngày chỉ hỗ trợ tối đa 2 ca chấm công');

    const mergedDeviceInfo = mergeAttendanceDeviceInfo(existing?.deviceInfo, dto.deviceInfo, now);
    const deviceSecurity = extractDeviceSecurity(mergedDeviceInfo);
    const checkInData = {
      checkInAt: now,
      checkInLat: dto.lat,
      checkInLng: dto.lng,
      checkInLocationId: geofence.locationId,
      checkInAccuracyMeters: dto.accuracyMeters,
      checkInDistanceMeters: geofence.distanceMeters,
      checkInPhotoUrl: photoUrl,
    };
    const record = await this.prisma.$transaction(async (tx) => {
      if (!existing) {
        const created = await tx.attendance.create({
          data: {
            employeeId: employee.id,
            workDate,
            ...checkInData,
            geofenceReason: geofence.reason,
            deviceInfo: mergedDeviceInfo as Prisma.InputJsonValue | undefined,
            matchScore,
            livenessPassed: recognitionEnabled && dto.livenessPassed,
            livenessChallenge: recognitionEnabled ? dto.livenessChallenge : undefined,
            livenessPolicy,
            ...(!recognitionEnabled
              ? {
                  approvalStatus: 'APPROVED',
                  exceptionType: null,
                  approvalRequestNote: null,
                }
              : {}),
            status,
          },
        });
        await tx.attendanceSession.create({
          data: { attendanceId: created.id, sequence: 1, source: 'ACTUAL_PUNCH', ...checkInData },
        });
        return created;
      }
      const sequence = (existing.sessions[0]?.sequence ?? 0) + 1;
      await tx.attendanceSession.create({
        data: { attendanceId: existing.id, sequence, source: 'ACTUAL_PUNCH', ...checkInData },
      });
      return tx.attendance.update({
        where: { id: existing.id },
        data: existing.checkInAt
          ? { deviceInfo: mergedDeviceInfo as Prisma.InputJsonValue | undefined }
          : {
              ...checkInData,
              geofenceReason: geofence.reason,
              deviceInfo: mergedDeviceInfo as Prisma.InputJsonValue | undefined,
              matchScore,
              livenessPassed: recognitionEnabled && dto.livenessPassed,
              livenessChallenge: recognitionEnabled ? dto.livenessChallenge : undefined,
              livenessPolicy,
              ...(!recognitionEnabled
                ? {
                    approvalStatus: 'APPROVED',
                    exceptionType: null,
                    approvalRequestNote: null,
                  }
                : {}),
              status,
            },
      });
    });

    await this.resetAttendanceIncidents(employee.id, workDate);
    await this.audit.record({
      action: 'CREATE',
      entity: 'AttendanceSession',
      entityId: record.id,
      after: {
        status,
        geofence: geofence.reason,
        locationId: geofence.locationId,
        livenessPolicy,
        session: existing ? (existing.sessions[0]?.sequence ?? 0) + 1 : 1,
      },
      ctx,
    });
    await this.safeEnsurePayslipDraft(employee.id, workDate, 'attendance:check-in', timezone);
    void this.purgeExpiredAuditPhotos();
    const [checkInSchedule, checkInHasLeave] = await Promise.all([
      this.resolveEffectiveScheduleForRecord(employee.id, workDate, record),
      this.hasApprovedLeaveOnDate(employee.id, workDate),
    ]);
    const checkInFlags = evaluateAttendanceStatusFlags({
      workDate,
      status: record.status,
      hasApprovedLeave: checkInHasLeave,
      schedule: checkInSchedule,
      sessions: [
        {
          sequence: existing ? (existing.sessions[0]?.sequence ?? 0) + 1 : 1,
          checkInAt: now,
          checkOutAt: null,
        },
      ],
      timezone,
      now,
    });
    return {
      ...this.withoutAuditPhotoKeys(record),
      isRootedDevice: deviceSecurity.isRooted,
      isEmulatorDevice: deviceSecurity.isEmulator,
      rootSignals: deviceSecurity.rootSignals,
      isWrongShift: checkInFlags.isWrongShift,
      isForgotCheckout: checkInFlags.isForgotCheckout,
      wrongShiftMinutes: checkInFlags.wrongShiftMinutes,
      statusFlags: checkInFlags.statusFlags,
      employee: { id: employee.id, fullName: employee.fullName },
      matchScore,
      overtime: await this.overtimeEligibility(employee.id, workDate, now),
    };
  }

  async checkOut(dto: CheckDto, ctx: AuditContext) {
    assertNotMockLocation(dto.deviceInfo);
    const recognitionEnabled = await this.faceRecognitionEnabled();
    if (!recognitionEnabled && !dto.photo)
      throw new BadRequestException('Cần ảnh chấm công để quản lý kiểm tra thủ công');
    const { employee, matchScore } = recognitionEnabled
      ? await this.verify(dto, 'CHECK_OUT')
      : await this.employeeForManualReview(dto.employeeId);
    if (recognitionEnabled)
      await this.assertLiveness(
        dto,
        await this.livenessPolicy(),
        ctx.actorId ?? '',
        employee.id,
        'CHECK_OUT',
      );

    const now = new Date();
    const timezone = await this.companyTimezone();
    const workDate = workDateInTimeZone(now, timezone);
    const geofence = await this.resolveGeofence(employee.id, dto, 'CHECK_OUT');
    const existing = await this.prisma.attendance.findUnique({
      where: { employeeId_workDate: { employeeId: employee.id, workDate } },
      include: { sessions: { orderBy: { sequence: 'desc' }, take: 1 } },
    });
    if (!existing) throw new BadRequestException('No check-in found for today');
    const latestSession = existing.sessions[0];
    if (!latestSession) throw new BadRequestException('Không tìm thấy phiên chấm công trong ngày');

    const photoUrl = dto.photo
      ? await this.storage.putBase64Image(`attendance/${employee.id}/out`, dto.photo)
      : undefined;

    const mergedDeviceInfo = mergeAttendanceDeviceInfo(existing.deviceInfo, dto.deviceInfo, now);
    const deviceSecurity = extractDeviceSecurity(mergedDeviceInfo);
    const checkOutData = {
      checkOutAt: now,
      checkOutLat: dto.lat,
      checkOutLng: dto.lng,
      checkOutLocationId: geofence.locationId,
      checkOutAccuracyMeters: dto.accuracyMeters,
      checkOutDistanceMeters: geofence.distanceMeters,
      checkOutPhotoUrl: photoUrl,
    };
    const record = await this.prisma.$transaction(async (tx) => {
      await tx.attendanceSession.update({
        where: { id: latestSession.id },
        data: {
          ...checkOutData,
          checkOutUpdateCount: { increment: latestSession.checkOutAt ? 1 : 0 },
        },
      });
      return tx.attendance.update({
        where: { id: existing.id },
        data: {
          ...checkOutData,
          ...(mergedDeviceInfo !== undefined
            ? { deviceInfo: mergedDeviceInfo as Prisma.InputJsonValue }
            : {}),
          ...(!recognitionEnabled
            ? {
                approvalStatus: 'APPROVED',
                exceptionType: null,
                approvalRequestNote: null,
              }
            : {}),
          // Older placeholder records may contain a session while their day
          // summary has no check-in. Repair that summary as part of checkout.
          ...(existing.checkInAt
            ? {}
            : {
                checkInAt: latestSession.checkInAt,
                checkInLat: latestSession.checkInLat,
                checkInLng: latestSession.checkInLng,
                checkInLocationId: latestSession.checkInLocationId,
                checkInAccuracyMeters: latestSession.checkInAccuracyMeters,
                checkInDistanceMeters: latestSession.checkInDistanceMeters,
                checkInPhotoUrl: latestSession.checkInPhotoUrl,
                status: 'PRESENT',
              }),
        },
      });
    });

    await this.resetAttendanceIncidents(employee.id, workDate);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'AttendanceSession',
      entityId: latestSession.id,
      after: {
        checkOut: true,
        updatedCheckOut: Boolean(latestSession.checkOutAt),
        geofence: geofence.reason,
        locationId: geofence.locationId,
      },
      ctx,
    });
    await this.safeMarkPayslipNeedsRecalc(
      [employee.id],
      workDate,
      'attendance:check-out',
      timezone,
    );
    void this.purgeExpiredAuditPhotos();
    const [checkInSchedule, checkInHasLeave] = await Promise.all([
      this.resolveEffectiveScheduleForRecord(employee.id, workDate, record),
      this.hasApprovedLeaveOnDate(employee.id, workDate),
    ]);
    const checkInFlags = evaluateAttendanceStatusFlags({
      workDate,
      status: record.status,
      hasApprovedLeave: checkInHasLeave,
      schedule: checkInSchedule,
      sessions: [
        {
          sequence: existing ? (existing.sessions[0]?.sequence ?? 0) + 1 : 1,
          checkInAt: now,
          checkOutAt: null,
        },
      ],
      timezone,
      now,
    });
    return {
      ...this.withoutAuditPhotoKeys(record),
      isRootedDevice: deviceSecurity.isRooted,
      isEmulatorDevice: deviceSecurity.isEmulator,
      rootSignals: deviceSecurity.rootSignals,
      isWrongShift: checkInFlags.isWrongShift,
      isForgotCheckout: checkInFlags.isForgotCheckout,
      wrongShiftMinutes: checkInFlags.wrongShiftMinutes,
      statusFlags: checkInFlags.statusFlags,
      employee: { id: employee.id, fullName: employee.fullName },
      matchScore,
      overtime: await this.overtimeEligibility(employee.id, workDate, now),
    };
  }

  async createApprovalRequest(
    dto: CreateAttendanceApprovalRequestDto,
    ctx: AuditContext,
    options?: { bypassRetroactiveLimit?: boolean; requireEvidencePhoto?: boolean; now?: Date },
  ) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, deletedAt: null },
      select: { id: true, fullName: true },
    });
    if (!employee) throw new NotFoundException('Không tìm thấy hồ sơ nhân viên');
    const now = options?.now ?? new Date();
    const currentWorkDate = workDateInTimeZone(now, await this.companyTimezone());
    const targetWorkDate = dto.workDate
      ? new Date(`${dto.workDate.slice(0, 10)}T00:00:00.000Z`)
      : currentWorkDate;
    const existing = await (dto.attendanceId
      ? this.prisma.attendance.findFirst({
          where: { id: dto.attendanceId, employeeId: employee.id },
          include: {
            sessions: { orderBy: { sequence: 'asc' } },
            _count: { select: { sessions: true } },
          },
        })
      : this.prisma.attendance.findUnique({
          where: {
            employeeId_workDate: {
              employeeId: employee.id,
              workDate: targetWorkDate,
            },
          },
          include: {
            sessions: { orderBy: { sequence: 'asc' } },
            _count: { select: { sessions: true } },
          },
        }));
    const workDate = existing?.workDate ?? targetWorkDate;
    await this.assertWorkDateIsEditable(workDate);
    await this.assertRetroactiveApprovalWindow(workDate, {
      bypassLimit: options?.bypassRetroactiveLimit,
      now,
    });
    await this.assertPayslipEditableForDate(workDate, [employee.id]);
    const existingPendingException =
      typeof this.prisma.attendanceExceptionRequest?.findFirst === 'function'
        ? await this.prisma.attendanceExceptionRequest.findFirst({
            where: {
              employeeId: employee.id,
              workDate,
              status: { in: ['PENDING', 'NEEDS_MORE_INFO'] },
            },
            orderBy: { createdAt: 'desc' },
          })
        : null;
    if (
      (existing?.approvalStatus === 'PENDING' || existingPendingException) &&
      dto.action !== 'REVIEW'
    )
      throw new BadRequestException('Đã có yêu cầu chờ duyệt cho ngày này');
    if (dto.action === 'REVIEW' && !existing && (dto.attendanceId || !dto.workDate))
      throw new BadRequestException('Chưa có lượt chấm công để gửi xin duyệt');
    const approvedDayExceptions =
      (dto.action === 'CHECK_IN' || dto.action === 'CHECK_OUT') &&
      typeof this.prisma.attendanceExceptionRequest?.findMany === 'function'
        ? await this.prisma.attendanceExceptionRequest.findMany({
            where: {
              employeeId: employee.id,
              workDate,
              status: 'APPROVED',
            },
            select: { proposedCheckIn: true, proposedCheckOut: true },
          })
        : [];
    const hasEffectiveCheckIn = Boolean(
      existing?.checkInAt || approvedDayExceptions.some((e) => Boolean(e.proposedCheckIn)),
    );
    const hasEffectiveCheckOut = Boolean(
      existing?.checkOutAt || approvedDayExceptions.some((e) => Boolean(e.proposedCheckOut)),
    );
    if (dto.action === 'CHECK_IN' && hasEffectiveCheckIn)
      throw new BadRequestException('Đã có giờ chấm vào; không thể tạo yêu cầu mới');
    if (dto.action === 'CHECK_OUT' && (!hasEffectiveCheckIn || hasEffectiveCheckOut))
      throw new BadRequestException('Chưa đủ điều kiện tạo yêu cầu chấm ra');

    const exceptionType = dto.exceptionType;
    const normalizedManualTimes =
      (exceptionType === 'OVERTIME' || exceptionType === 'WRONG_SCHEDULE') &&
      dto.manualScheduleTimes
        ? this.normalizeManualScheduleTimes(dto.manualScheduleTimes)
        : undefined;
    if (exceptionType === 'OVERTIME') {
      if (!normalizedManualTimes) {
        if (!existing?.checkOutAt)
          throw new BadRequestException('Chỉ có thể xin làm thêm sau khi đã chấm ra');
        if (!dto.overtimeMinutes || dto.overtimeMinutes < 1 || dto.overtimeMinutes > 1440)
          throw new BadRequestException('Hãy điền khung giờ ca làm thêm hợp lệ');
        const eligible = await this.overtimeEligibility(employee.id, workDate, existing.checkOutAt);
        if (!eligible.canRequest || dto.overtimeMinutes > eligible.eligibleMinutes)
          throw new BadRequestException('Số phút xin làm thêm vượt quá thời gian thực tế sau ca');
      }
    }
    if (exceptionType === 'FACE_UNRECOGNIZED') {
      if (!dto.targetEmployeeId)
        throw new BadRequestException('Hãy chọn tài khoản nhân viên cần gắn lại lượt chấm');
      const target = await this.prisma.employee.findFirst({
        where: { id: dto.targetEmployeeId, deletedAt: null },
        select: { id: true },
      });
      if (!target) throw new NotFoundException('Không tìm thấy tài khoản nhân viên được chọn');
    }
    if (['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(exceptionType)) {
      if (!dto.branchLocationId) throw new BadRequestException('Hãy chọn chi nhánh/điểm chấm công');
      const location = await this.prisma.branchLocation.findFirst({
        where: {
          id: dto.branchLocationId,
          isActive: true,
          branch: { isActive: true },
        },
        select: { id: true },
      });
      if (!location) throw new NotFoundException('Điểm chấm công đã chọn không hợp lệ');
    }
    let requestedSchedule: {
      id: string;
      name: string;
      startTime?: string;
      endTime?: string;
      secondStartTime?: string | null;
      secondEndTime?: string | null;
    } | null = null;
    if (exceptionType === 'WRONG_SCHEDULE') {
      if (!normalizedManualTimes) {
        if (!dto.workScheduleId)
          throw new BadRequestException('Hãy chọn ca làm thay thế hoặc nhập khung giờ ca thủ công');
        requestedSchedule = await this.prisma.workSchedule.findUnique({
          where: { id: dto.workScheduleId },
          select: {
            id: true,
            name: true,
            startTime: true,
            endTime: true,
            secondStartTime: true,
            secondEndTime: true,
          },
        });
        if (!requestedSchedule) throw new NotFoundException('Ca làm đã chọn không tồn tại');
      }
    } else if (
      dto.workScheduleId &&
      (isAttendanceIncidentTypeValue(exceptionType) ||
        exceptionType === 'LATE_ARRIVAL' ||
        exceptionType === 'OVERTIME')
    ) {
      requestedSchedule = await this.prisma.workSchedule.findUnique({
        where: { id: dto.workScheduleId },
        select: { id: true, name: true },
      });
      if (!requestedSchedule) throw new NotFoundException('Ca làm đã chọn không tồn tại');
    }
    if (exceptionType === 'WRONG_SCHEDULE' && dto.workScheduleBranchIds?.length) {
      const expectedCount = normalizedManualTimes
        ? normalizedManualTimes.secondStartTime && normalizedManualTimes.secondEndTime
          ? 2
          : 1
        : requestedSchedule?.secondStartTime && requestedSchedule?.secondEndTime
          ? 2
          : 1;
      if (dto.workScheduleBranchIds.length !== expectedCount)
        throw new BadRequestException('Hãy chọn cửa hàng cho từng khung giờ của ca');
      const branches = await this.prisma.branch.count({
        where: { id: { in: dto.workScheduleBranchIds }, isActive: true },
      });
      if (branches !== new Set(dto.workScheduleBranchIds).size)
        throw new BadRequestException('Cửa hàng được chọn không hợp lệ');
    }

    // Strict In/Out punch proposal boundary: ONLY MISSED_PUNCH and App-error incidents may propose In/Out punches.
    if (!isInOutPunchProposableType(exceptionType)) {
      if (exceptionType === 'LATE_ARRIVAL') {
        if (dto.proposedCheckOut || dto.proposedCheckIn2 || dto.proposedCheckOut2) {
          throw new BadRequestException('Đơn xin đi muộn không được đề xuất sửa giờ chấm In/Out');
        }
      } else if (
        dto.proposedCheckIn ||
        dto.proposedCheckOut ||
        dto.proposedCheckIn2 ||
        dto.proposedCheckOut2
      ) {
        throw new BadRequestException(
          'Chỉ đơn quên chấm, bù công hoặc lỗi ứng dụng mới được đề xuất giờ In/Out',
        );
      }
    }

    // Owner Decision e9450: 100% of exception/incident types require >= 1 valid evidence photo
    // when submitted/edited by the employee themselves; exempt when created on behalf by a manager.
    const requiresEvidence = options?.requireEvidencePhoto ?? true;

    if (exceptionType === 'LATE_ARRIVAL') {
      const reqLateIn = dto.proposedCheckIn ? new Date(dto.proposedCheckIn) : null;
      if (!reqLateIn || Number.isNaN(reqLateIn.getTime())) {
        throw new BadRequestException('Cần nhập giờ dự kiến đến cho đơn xin đi muộn');
      }
    }

    if (exceptionType === 'MISSED_PUNCH') {
      const s1 = existing?.sessions?.find((s) => s.sequence === 1) ?? existing?.sessions?.[0];
      const s2 =
        existing?.sessions?.find((s) => s.sequence === 2) ??
        (existing?.sessions && existing.sessions.length >= 2 ? existing.sessions[1] : undefined);
      const recordedIn1 = s1?.checkInAt ?? existing?.checkInAt ?? null;
      const recordedOut1 = s1?.checkOutAt ?? (!s2 ? (existing?.checkOutAt ?? null) : null);
      const recordedIn2 = s2?.checkInAt ?? null;
      const recordedOut2 = s2?.checkOutAt ?? null;

      const reqIn1 = dto.proposedCheckIn ? new Date(dto.proposedCheckIn) : null;
      const reqOut1 = dto.proposedCheckOut ? new Date(dto.proposedCheckOut) : null;
      const reqIn2 = dto.proposedCheckIn2 ? new Date(dto.proposedCheckIn2) : null;
      const reqOut2 = dto.proposedCheckOut2 ? new Date(dto.proposedCheckOut2) : null;

      const effIn1 = reqIn1 ?? recordedIn1;
      const effOut1 = reqOut1 ?? recordedOut1;
      const effIn2 = reqIn2 ?? recordedIn2;
      const effOut2 = reqOut2 ?? recordedOut2;

      if (!effIn1 || !effOut1) {
        throw new BadRequestException('Ngày chấm thiếu bắt buộc nhập đủ giờ vào và giờ ra');
      }
      if (effOut1 <= effIn1) {
        throw new BadRequestException('Giờ ra ca 1 phải sau giờ vào ca 1');
      }
      const hasTwoShifts = Boolean(s2 || reqIn2 || reqOut2);
      if (hasTwoShifts) {
        if (!effIn2 || !effOut2) {
          throw new BadRequestException('Ca 2 chấm thiếu bắt buộc nhập đủ giờ vào 2 và giờ ra 2');
        }
        if (effOut2 <= effIn2) {
          throw new BadRequestException('Giờ ra ca 2 phải sau giờ vào ca 2');
        }
      }
    }

    const rawIncomingPhotos = (dto.evidencePhotos ?? []).map((p) => p.trim()).filter(Boolean);
    if (dto.photo?.trim() && !isValidEvidenceImageValue(dto.photo)) {
      throw new BadRequestException('Ảnh minh chứng không hợp lệ (cần ảnh base64 hoặc URL hợp lệ)');
    }
    if (rawIncomingPhotos.some((p) => !isValidEvidenceImageValue(p))) {
      throw new BadRequestException('Ảnh minh chứng không hợp lệ (cần ảnh base64 hoặc URL hợp lệ)');
    }
    const photoUrl = dto.photo?.trim()
      ? await this.storeEvidencePhoto(`attendance/${employee.id}/approval`, dto.photo)
      : undefined;
    const currentEvidencePhotoUrls =
      existingPendingException?.evidencePhotoUrls ??
      (existing?.approvalStatus === 'PENDING' ? existing.approvalEvidencePhotoUrls : []);
    const removedEvidencePhotoUrls = (dto.removeEvidencePhotoIndexes ?? [])
      .map((index) => currentEvidencePhotoUrls[index])
      .filter((key): key is string => Boolean(key));
    const existingEvidencePhotoUrls = currentEvidencePhotoUrls.filter(
      (_, index) => !dto.removeEvidencePhotoIndexes?.includes(index),
    );
    if (existingEvidencePhotoUrls.length + rawIncomingPhotos.length > 5)
      throw new BadRequestException('Mỗi yêu cầu chỉ hỗ trợ tối đa 5 ảnh chứng minh');
    if (
      requiresEvidence &&
      existingEvidencePhotoUrls.length + rawIncomingPhotos.length + (photoUrl ? 1 : 0) < 1
    ) {
      throw new BadRequestException('Bắt buộc đính kèm ít nhất 1 ảnh minh chứng');
    }
    const addedEvidencePhotoUrls = await Promise.all(
      rawIncomingPhotos.map((photo) =>
        this.storeEvidencePhoto(`attendance/${employee.id}/approval-evidence`, photo),
      ),
    );
    const approvalEvidencePhotoUrls = [
      ...existingEvidencePhotoUrls,
      ...addedEvidencePhotoUrls,
      ...(photoUrl &&
      !addedEvidencePhotoUrls.includes(photoUrl) &&
      !existingEvidencePhotoUrls.includes(photoUrl)
        ? [photoUrl]
        : []),
    ];
    const previousApprovalUpdate = (existingPendingException?.payload ??
      existing?.approvalUpdate ??
      {}) as unknown as AttendanceApprovalUpdate;
    const allowProposedPunchStorage = isInOutPunchProposableType(exceptionType);
    const autoProposedCheckInIso =
      dto.proposedCheckIn ?? (dto.action === 'CHECK_IN' ? now.toISOString() : undefined);
    const autoProposedCheckOutIso =
      dto.proposedCheckOut ?? (dto.action === 'CHECK_OUT' ? now.toISOString() : undefined);
    const nextItem: NonNullable<AttendanceApprovalUpdate['items']>[number] = {
      type: exceptionType,
      decision: 'PENDING',
      ...(exceptionType === 'FACE_UNRECOGNIZED' && dto.targetEmployeeId
        ? { targetEmployeeId: dto.targetEmployeeId }
        : {}),
      ...(['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(
        exceptionType,
      ) && dto.branchLocationId
        ? { branchLocationId: dto.branchLocationId }
        : {}),
      ...(requestedSchedule &&
      (exceptionType === 'WRONG_SCHEDULE' ||
        exceptionType === 'LATE_ARRIVAL' ||
        exceptionType === 'OVERTIME' ||
        isAttendanceIncidentTypeValue(exceptionType))
        ? {
            workScheduleId: requestedSchedule.id,
            workScheduleName: requestedSchedule.name,
          }
        : {}),
      ...(dto.workScheduleBranchIds?.length &&
      (exceptionType === 'WRONG_SCHEDULE' ||
        exceptionType === 'LATE_ARRIVAL' ||
        exceptionType === 'OVERTIME')
        ? { workScheduleBranchIds: dto.workScheduleBranchIds }
        : {}),
      ...(allowProposedPunchStorage
        ? {
            ...(autoProposedCheckInIso ? { proposedCheckIn: autoProposedCheckInIso } : {}),
            ...(autoProposedCheckOutIso ? { proposedCheckOut: autoProposedCheckOutIso } : {}),
            ...(dto.proposedCheckIn2 ? { proposedCheckIn2: dto.proposedCheckIn2 } : {}),
            ...(dto.proposedCheckOut2 ? { proposedCheckOut2: dto.proposedCheckOut2 } : {}),
          }
        : exceptionType === 'LATE_ARRIVAL' && dto.proposedCheckIn
          ? { proposedCheckIn: dto.proposedCheckIn }
          : {}),
      ...((exceptionType === 'OVERTIME' || exceptionType === 'WRONG_SCHEDULE') &&
      normalizedManualTimes
        ? { manualScheduleTimes: normalizedManualTimes }
        : exceptionType === 'OVERTIME' && dto.overtimeMinutes
          ? { overtimeMinutes: dto.overtimeMinutes }
          : {}),
    };
    const approvalUpdate: AttendanceApprovalUpdate = {
      ...previousApprovalUpdate,
      items: [
        ...(previousApprovalUpdate.items ?? []).filter((item) => item.type !== exceptionType),
        nextItem,
      ],
      ...(dto.targetEmployeeId ? { targetEmployeeId: dto.targetEmployeeId } : {}),
      ...(dto.branchLocationId ? { branchLocationId: dto.branchLocationId } : {}),
      ...(requestedSchedule
        ? { workScheduleId: requestedSchedule.id }
        : exceptionType === 'WRONG_SCHEDULE' && normalizedManualTimes
          ? { workScheduleId: undefined }
          : dto.workScheduleId
            ? { workScheduleId: dto.workScheduleId }
            : {}),
      ...(dto.workScheduleBranchIds?.length
        ? { workScheduleBranchIds: dto.workScheduleBranchIds }
        : {}),
      ...(dto.appliesTo
        ? { appliesTo: dto.appliesTo }
        : dto.action === 'CHECK_IN' || dto.action === 'CHECK_OUT'
          ? { appliesTo: dto.action }
          : {}),
      ...(allowProposedPunchStorage
        ? {
            ...(autoProposedCheckInIso ? { proposedCheckIn: autoProposedCheckInIso } : {}),
            ...(autoProposedCheckOutIso ? { proposedCheckOut: autoProposedCheckOutIso } : {}),
            ...(dto.proposedCheckIn2 ? { proposedCheckIn2: dto.proposedCheckIn2 } : {}),
            ...(dto.proposedCheckOut2 ? { proposedCheckOut2: dto.proposedCheckOut2 } : {}),
          }
        : exceptionType === 'LATE_ARRIVAL' && dto.proposedCheckIn
          ? { proposedCheckIn: dto.proposedCheckIn }
          : {}),
      ...(normalizedManualTimes
        ? {}
        : dto.overtimeMinutes
          ? { overtimeMinutes: dto.overtimeMinutes }
          : {}),
    };
    if (!allowProposedPunchStorage) {
      if (exceptionType !== 'LATE_ARRIVAL') {
        delete approvalUpdate.proposedCheckIn;
      }
      delete approvalUpdate.proposedCheckOut;
      delete approvalUpdate.proposedCheckIn2;
      delete approvalUpdate.proposedCheckOut2;
    }
    if (exceptionType === 'WRONG_SCHEDULE' && normalizedManualTimes) {
      delete approvalUpdate.workScheduleId;
    }

    // Hard Invariant 1: NEVER mutate Attendance or AttendanceSession when creating an exception request.
    // Store decoupled in AttendanceExceptionRequest so valid shifts on the same day remain untouched.
    const exceptionData = {
      employeeId: employee.id,
      attendanceId: existing?.id ?? null,
      workDate,
      action: dto.action,
      exceptionType,
      isManualAttendance: false,
      appliesTo:
        dto.appliesTo ??
        (dto.action === 'CHECK_IN' || dto.action === 'CHECK_OUT' ? dto.action : null),
      status: 'PENDING' as const,
      note: dto.note,
      reviewNote: null,
      reviewedById: null,
      reviewedAt: null,
      proposedCheckIn: autoProposedCheckInIso ? new Date(autoProposedCheckInIso) : null,
      proposedCheckOut: autoProposedCheckOutIso ? new Date(autoProposedCheckOutIso) : null,
      proposedCheckIn2: dto.proposedCheckIn2 ? new Date(dto.proposedCheckIn2) : null,
      proposedCheckOut2: dto.proposedCheckOut2 ? new Date(dto.proposedCheckOut2) : null,
      workScheduleId:
        exceptionType === 'WRONG_SCHEDULE' && normalizedManualTimes
          ? null
          : (requestedSchedule?.id ?? dto.workScheduleId ?? null),
      workScheduleName:
        exceptionType === 'WRONG_SCHEDULE' && normalizedManualTimes
          ? 'Thủ công'
          : (requestedSchedule?.name ?? null),
      workScheduleBranchIds: dto.workScheduleBranchIds ?? [],
      manualScheduleTimes: normalizedManualTimes
        ? (normalizedManualTimes as unknown as Prisma.InputJsonValue)
        : Prisma.JsonNull,
      branchLocationId: dto.branchLocationId ?? null,
      targetEmployeeId: dto.targetEmployeeId ?? null,
      overtimeMinutes: dto.overtimeMinutes ?? null,
      evidencePhotoUrls: approvalEvidencePhotoUrls,
      photoUrl: photoUrl ?? existingPendingException?.photoUrl ?? null,
      lat: dto.lat ?? null,
      lng: dto.lng ?? null,
      accuracyMeters: dto.accuracyMeters ?? null,
      deviceInfo: (dto.deviceInfo as Prisma.InputJsonValue | undefined) ?? Prisma.JsonNull,
      payload: Object.keys(approvalUpdate).length
        ? (approvalUpdate as Prisma.InputJsonValue)
        : Prisma.JsonNull,
    };

    const isUpdatingPendingRequest = Boolean(
      existingPendingException || existing?.approvalStatus === 'PENDING',
    );
    const savedException =
      typeof this.prisma.attendanceExceptionRequest?.create === 'function'
        ? existingPendingException
          ? await this.prisma.attendanceExceptionRequest.update({
              where: { id: existingPendingException.id },
              data: exceptionData,
            })
          : await this.prisma.attendanceExceptionRequest.create({
              data: exceptionData,
            })
        : {
            id: existing?.id ?? randomUUID(),
            ...exceptionData,
            createdAt: now,
            updatedAt: now,
          };

    await Promise.all(removedEvidencePhotoUrls.map((key) => this.storage.remove(key)));
    if (isAttendanceIncidentTypeValue(exceptionType)) {
      await this.resetAttendanceIncidents(employee.id, workDate, exceptionType);
    }
    await this.audit.record({
      action: isUpdatingPendingRequest ? 'UPDATE' : 'CREATE',
      entity: 'AttendanceApprovalRequest',
      entityId: savedException.id,
      after: {
        action: dto.action,
        operation: isUpdatingPendingRequest ? 'UPDATE' : 'CREATE',
        exceptionType,
        decoupledExceptionRequest: true,
      },
      ctx,
    });
    if (!isUpdatingPendingRequest && typeof this.notifications?.notifyPermission === 'function') {
      await this.notifications.notifyPermission(
        'attendance:review',
        {
          type: 'ATTENDANCE_APPROVAL_SUBMITTED',
          title: 'Có yêu cầu chấm công mới',
          body: `${employee.fullName} gửi yêu cầu chấm công cần phê duyệt`,
          data: {
            attendanceId: savedException.id,
            employeeId: employee.id,
            actionUrl: `/dashboard/phe-duyet?attendanceId=${savedException.id}`,
          },
        },
        ctx.actorId,
      );
    }
    return {
      id: savedException.id,
      employeeId: employee.id,
      attendanceId: savedException.attendanceId,
      workDate: savedException.workDate,
      approvalStatus: 'PENDING' as const,
      exceptionType: savedException.exceptionType,
      approvalRequestNote: savedException.note,
      approvalEvidencePhotoUrls: savedException.evidencePhotoUrls,
      approvalUpdate,
      manualWorkScheduleId: savedException.workScheduleId,
      manualWorkScheduleName: savedException.workScheduleName,
      proposedCheckIn: savedException.proposedCheckIn,
      proposedCheckOut: savedException.proposedCheckOut,
      proposedCheckIn2: savedException.proposedCheckIn2,
      proposedCheckOut2: savedException.proposedCheckOut2,
      checkInAt: existing?.checkInAt ?? null,
      checkOutAt: existing?.checkOutAt ?? null,
      status: existing?.status ?? 'ABSENT',
      createdAt: savedException.createdAt,
      employee,
    };
  }

  async createManualAttendanceRequest(
    dto: CreateManualAttendanceRequestDto,
    ctx: AuditContext,
    options?: { requireEvidencePhoto?: boolean },
  ) {
    const exceptionType = dto.exceptionType ?? 'FACE_UNRECOGNIZED';
    const requireEvidencePhoto = options?.requireEvidencePhoto ?? true;
    const trimmedPhoto = dto.photo?.trim() ?? '';
    if (trimmedPhoto && !isValidEvidenceImageValue(trimmedPhoto)) {
      throw new BadRequestException('Ảnh minh chứng không hợp lệ (cần ảnh base64 hoặc URL hợp lệ)');
    }
    if (requireEvidencePhoto && !trimmedPhoto) {
      throw new BadRequestException('Bắt buộc đính kèm ít nhất 1 ảnh minh chứng hợp lệ');
    }

    const [employee, schedule, branchLocation] = await Promise.all([
      this.prisma.employee.findFirst({
        where: { id: dto.employeeId, deletedAt: null },
        select: { id: true, fullName: true },
      }),
      this.prisma.workSchedule.findUnique({
        where: { id: dto.workScheduleId },
        select: { id: true, name: true },
      }),
      dto.branchLocationId
        ? this.prisma.branchLocation.findFirst({
            where: {
              id: dto.branchLocationId,
              isActive: true,
              branch: { isActive: true },
            },
            select: { id: true },
          })
        : Promise.resolve(null),
    ]);
    if (!employee) throw new NotFoundException('Không tìm thấy hồ sơ nhân viên');
    if (!schedule) throw new NotFoundException('Không tìm thấy ca làm việc');
    if (dto.branchLocationId && !branchLocation)
      throw new NotFoundException('Invalid or inactive attendance location');
    if (
      ['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(exceptionType) &&
      !branchLocation
    )
      throw new BadRequestException('Hãy chọn chi nhánh/điểm chấm công cho lỗi GPS');

    const now = new Date();
    const workDate = workDateInTimeZone(now, await this.companyTimezone());
    await this.assertWorkDateIsEditable(workDate);
    await this.assertPayslipEditableForDate(workDate, [employee.id]);
    const existing = await this.prisma.attendance.findUnique({
      where: { employeeId_workDate: { employeeId: employee.id, workDate } },
      include: {
        sessions: { orderBy: { sequence: 'desc' }, take: 1 },
        _count: { select: { sessions: true } },
      },
    });
    const existingPendingManual =
      typeof this.prisma.attendanceExceptionRequest?.findFirst === 'function'
        ? await this.prisma.attendanceExceptionRequest.findFirst({
            where: {
              employeeId: employee.id,
              workDate,
              isManualAttendance: true,
              status: { in: ['PENDING', 'NEEDS_MORE_INFO'] },
            },
          })
        : null;
    if (existing?.approvalStatus === 'PENDING' || existingPendingManual)
      throw new BadRequestException('Đã có phiên chấm công chờ duyệt hôm nay');
    const latestSession = existing?.sessions[0];
    if (dto.action === 'CHECK_IN' && latestSession && !latestSession.checkOutAt)
      throw new BadRequestException('Bạn đang có một ca chưa chấm ra');
    if (dto.action === 'CHECK_IN' && (existing?._count.sessions ?? 0) >= 2)
      throw new BadRequestException('Mỗi ngày chỉ hỗ trợ tối đa 2 ca chấm công');
    if (dto.action === 'CHECK_OUT' && (!latestSession || latestSession.checkOutAt))
      throw new BadRequestException('Chưa đủ điều kiện để chấm ra thủ công');

    const photoUrl = trimmedPhoto
      ? await this.storeEvidencePhoto(`attendance/${employee.id}/manual`, trimmedPhoto)
      : null;

    const sessionCount = existing?._count.sessions ?? 0;
    const isSecondShiftCheckIn = dto.action === 'CHECK_IN' && sessionCount === 1;
    const isSecondShiftCheckOut =
      dto.action === 'CHECK_OUT' && (latestSession?.sequence ?? 1) === 2;

    const approvalUpdatePayload: AttendanceApprovalUpdate = {
      items: [
        {
          type: exceptionType,
          decision: 'PENDING',
          workScheduleId: schedule.id,
          workScheduleName: schedule.name,
          ...(exceptionType !== 'FACE_UNRECOGNIZED' && branchLocation
            ? { branchLocationId: branchLocation.id }
            : {}),
          ...(exceptionType === 'FACE_UNRECOGNIZED' ? { targetEmployeeId: employee.id } : {}),
          ...(dto.action === 'CHECK_IN'
            ? isSecondShiftCheckIn
              ? { proposedCheckIn2: now.toISOString() }
              : { proposedCheckIn: now.toISOString() }
            : isSecondShiftCheckOut
              ? { proposedCheckOut2: now.toISOString() }
              : { proposedCheckOut: now.toISOString() }),
        },
      ],
      workScheduleId: schedule.id,
      ...(exceptionType !== 'FACE_UNRECOGNIZED' && branchLocation
        ? { branchLocationId: branchLocation.id }
        : {}),
      ...(exceptionType === 'FACE_UNRECOGNIZED' ? { targetEmployeeId: employee.id } : {}),
      appliesTo: dto.action,
      ...(dto.action === 'CHECK_IN'
        ? isSecondShiftCheckIn
          ? { proposedCheckIn2: now.toISOString() }
          : { proposedCheckIn: now.toISOString() }
        : isSecondShiftCheckOut
          ? { proposedCheckOut2: now.toISOString() }
          : { proposedCheckOut: now.toISOString() }),
    };

    // Hard Invariant 1: NEVER mutate Attendance or AttendanceSession on manual attendance submission.
    const manualExceptionData = {
      employeeId: employee.id,
      attendanceId: existing?.id ?? null,
      workDate,
      action: dto.action,
      exceptionType,
      isManualAttendance: true,
      appliesTo: dto.action,
      status: 'PENDING' as const,
      note: dto.reason,
      proposedCheckIn: dto.action === 'CHECK_IN' && !isSecondShiftCheckIn ? now : null,
      proposedCheckOut: dto.action === 'CHECK_OUT' && !isSecondShiftCheckOut ? now : null,
      proposedCheckIn2: dto.action === 'CHECK_IN' && isSecondShiftCheckIn ? now : null,
      proposedCheckOut2: dto.action === 'CHECK_OUT' && isSecondShiftCheckOut ? now : null,
      workScheduleId: schedule.id,
      workScheduleName: schedule.name,
      branchLocationId: branchLocation?.id ?? null,
      targetEmployeeId: exceptionType === 'FACE_UNRECOGNIZED' ? employee.id : null,
      evidencePhotoUrls: photoUrl ? [photoUrl] : [],
      photoUrl,
      lat: dto.lat ?? null,
      lng: dto.lng ?? null,
      accuracyMeters: dto.accuracyMeters ?? null,
      deviceInfo: {
        ...(dto.deviceInfo ?? {}),
        manualAttendance: true,
      } as Prisma.InputJsonValue,
      payload: approvalUpdatePayload as unknown as Prisma.InputJsonValue,
    };

    const savedManual =
      typeof this.prisma.attendanceExceptionRequest?.create === 'function'
        ? await this.prisma.attendanceExceptionRequest.create({
            data: manualExceptionData,
          })
        : {
            id: existing?.id ?? randomUUID(),
            ...manualExceptionData,
            createdAt: now,
            updatedAt: now,
          };

    if (isAttendanceIncidentTypeValue(exceptionType)) {
      await this.resetAttendanceIncidents(employee.id, workDate, exceptionType);
    }
    await this.audit.record({
      action: 'CREATE',
      entity: 'ManualAttendanceRequest',
      entityId: savedManual.id,
      after: {
        employeeId: employee.id,
        action: dto.action,
        exceptionType,
        workScheduleId: schedule.id,
        approvalStatus: 'PENDING',
        decoupledExceptionRequest: true,
      },
      ctx,
    });
    if (typeof this.notifications?.notifyPermission === 'function') {
      await this.notifications.notifyPermission(
        'attendance:review',
        {
          type: 'ATTENDANCE_APPROVAL_SUBMITTED',
          title: 'Có yêu cầu chấm công thủ công mới',
          body: `${employee.fullName} gửi yêu cầu chấm công thủ công cần phê duyệt`,
          data: {
            attendanceId: savedManual.id,
            employeeId: employee.id,
            actionUrl: `/dashboard/phe-duyet?attendanceId=${savedManual.id}`,
          },
        },
        ctx.actorId,
      );
    }
    return {
      id: savedManual.id,
      employeeId: employee.id,
      attendanceId: savedManual.attendanceId,
      workDate: savedManual.workDate,
      approvalStatus: 'PENDING' as const,
      exceptionType,
      approvalRequestNote: dto.reason,
      approvalUpdate: approvalUpdatePayload,
      manualWorkScheduleId: schedule.id,
      manualWorkScheduleName: schedule.name,
      proposedCheckIn: savedManual.proposedCheckIn,
      proposedCheckOut: savedManual.proposedCheckOut,
      proposedCheckIn2: savedManual.proposedCheckIn2,
      proposedCheckOut2: savedManual.proposedCheckOut2,
      checkInAt: existing?.checkInAt ?? null,
      checkOutAt: existing?.checkOutAt ?? null,
      status: existing?.status ?? 'ABSENT',
      createdAt: savedManual.createdAt,
      employee,
      workSchedule: schedule,
    };
  }

  async recordAttendanceIncident(
    employeeId: string,
    dto: RecordAttendanceIncidentDto,
    options?: {
      skipEmployeeCheck?: boolean;
      locationName?: string | null;
      branchName?: string | null;
      now?: Date;
    },
  ): Promise<AttendanceIncidentState> {
    if (!options?.skipEmployeeCheck) {
      const employee = await this.prisma.employee.findFirst({
        where: { id: employeeId, deletedAt: null },
        select: { id: true },
      });
      if (!employee) {
        throw new NotFoundException('Không tìm thấy hồ sơ nhân viên');
      }
    }

    const now = options?.now ?? new Date();
    const timezone = await this.companyTimezone();
    const workDate = workDateInTimeZone(now, timezone);
    const workDateIso = isoDateInTimeZone(now, timezone);
    const appliesTo = dto.appliesTo ?? (await this.inferIncidentAppliesTo(employeeId, workDate));

    const existing = await this.prisma.attendanceIncidentCounter.findUnique({
      where: {
        employeeId_workDate_incidentType: {
          employeeId,
          workDate,
          incidentType: dto.incidentType,
        },
      },
    });

    const existingDetail = parseIncidentErrorDetail(existing?.lastErrorDetail);
    const activeExisting = Boolean(existing && existing.failureCount > 0);
    const existingKeys = activeExisting ? existingDetail.recentAttemptKeys : [];
    const normalizedAttemptKey = dto.attemptKey?.trim() || undefined;

    const duplicateByKey = Boolean(
      activeExisting && normalizedAttemptKey && existingKeys.includes(normalizedAttemptKey),
    );
    const elapsedMs = existing?.lastFailedAt
      ? now.getTime() - new Date(existing.lastFailedAt).getTime()
      : Number.POSITIVE_INFINITY;
    const duplicateByWindow = Boolean(
      activeExisting &&
        !normalizedAttemptKey &&
        existing?.appliesTo === appliesTo &&
        elapsedMs >= 0 &&
        elapsedMs < INCIDENT_DEDUP_WINDOW_MS,
    );
    const deduplicated = duplicateByKey || duplicateByWindow;

    if (deduplicated && existing) {
      return this.buildIncidentState(
        employeeId,
        workDateIso,
        timezone,
        {
          incidentType: dto.incidentType,
          failureCount: existing.failureCount,
          appliesTo: existing.appliesTo === 'CHECK_OUT' ? 'CHECK_OUT' : 'CHECK_IN',
          branchId: existing.branchId,
          branchLocationId: existing.branchLocationId,
          workScheduleId: existing.workScheduleId,
          lastFailedAt: new Date(existing.lastFailedAt),
          lastErrorDetail: existingDetail,
        },
        true,
      );
    }

    const nextFailureCount = activeExisting ? (existing?.failureCount ?? 0) + 1 : 1;
    const nextAttemptKeys = normalizedAttemptKey
      ? [...existingKeys, normalizedAttemptKey].slice(-INCIDENT_MAX_RECENT_ATTEMPT_KEYS)
      : existingKeys;
    const nextDetail: AttendanceIncidentErrorDetail = {
      errorMessage:
        dto.errorMessage?.trim() || (activeExisting ? existingDetail.errorMessage : null) || null,
      distanceMeters:
        dto.distanceMeters !== undefined
          ? dto.distanceMeters
          : activeExisting
            ? (existingDetail.distanceMeters ?? null)
            : null,
      radiusMeters:
        dto.radiusMeters !== undefined
          ? dto.radiusMeters
          : activeExisting
            ? (existingDetail.radiusMeters ?? null)
            : null,
      locationName:
        options?.locationName !== undefined
          ? options.locationName
          : activeExisting
            ? (existingDetail.locationName ?? null)
            : null,
      branchName:
        options?.branchName !== undefined
          ? options.branchName
          : activeExisting
            ? (existingDetail.branchName ?? null)
            : null,
      recentAttemptKeys: nextAttemptKeys,
    };

    const nextBranchId = dto.branchId ?? (activeExisting ? (existing?.branchId ?? null) : null);
    const nextBranchLocationId =
      dto.branchLocationId ?? (activeExisting ? (existing?.branchLocationId ?? null) : null);
    const nextWorkScheduleId =
      dto.workScheduleId ?? (activeExisting ? (existing?.workScheduleId ?? null) : null);

    const saved = await this.prisma.attendanceIncidentCounter.upsert({
      where: {
        employeeId_workDate_incidentType: {
          employeeId,
          workDate,
          incidentType: dto.incidentType,
        },
      },
      create: {
        employeeId,
        workDate,
        incidentType: dto.incidentType,
        failureCount: nextFailureCount,
        appliesTo,
        branchId: nextBranchId,
        branchLocationId: nextBranchLocationId,
        workScheduleId: nextWorkScheduleId,
        lastFailedAt: now,
        lastErrorDetail: nextDetail as unknown as Prisma.InputJsonValue,
        resetAt: null,
      },
      update: {
        failureCount: nextFailureCount,
        appliesTo,
        branchId: nextBranchId,
        branchLocationId: nextBranchLocationId,
        workScheduleId: nextWorkScheduleId,
        lastFailedAt: now,
        lastErrorDetail: nextDetail as unknown as Prisma.InputJsonValue,
        resetAt: null,
      },
    });

    return this.buildIncidentState(
      employeeId,
      workDateIso,
      timezone,
      {
        incidentType: dto.incidentType,
        failureCount: saved.failureCount,
        appliesTo: saved.appliesTo === 'CHECK_OUT' ? 'CHECK_OUT' : appliesTo,
        branchId: saved.branchId,
        branchLocationId: saved.branchLocationId,
        workScheduleId: saved.workScheduleId,
        lastFailedAt: new Date(saved.lastFailedAt),
        lastErrorDetail: nextDetail,
      },
      false,
    );
  }

  async getAttendanceIncidentStatus(
    employeeId: string,
    query?: AttendanceIncidentStatusQueryDto,
  ): Promise<AttendanceIncidentStatusResponse> {
    const timezone = await this.companyTimezone();
    let workDate: Date;
    if (query?.workDate) {
      const normalized = query.workDate.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
        throw new BadRequestException('Ngày làm việc phải có định dạng YYYY-MM-DD');
      }
      workDate = workDateFromIsoDate(normalized);
      if (Number.isNaN(workDate.getTime()) || workDate.toISOString().slice(0, 10) !== normalized) {
        throw new BadRequestException('Ngày làm việc không hợp lệ');
      }
    } else {
      workDate = workDateInTimeZone(new Date(), timezone);
    }
    const workDateIso = workDate.toISOString().slice(0, 10);

    const rows = await this.prisma.attendanceIncidentCounter.findMany({
      where: {
        employeeId,
        workDate,
        failureCount: { gt: 0 },
        ...(query?.incidentType ? { incidentType: query.incidentType } : {}),
      },
      orderBy: [{ lastFailedAt: 'desc' }],
    });

    const threshold = await this.companyAttendanceIncidentThreshold();
    const items: AttendanceIncidentState[] = [];
    for (const row of rows) {
      if (!isAttendanceIncidentTypeValue(row.incidentType)) continue;
      const appliesTo: AttendanceIncidentAppliesToDtoValue =
        row.appliesTo === 'CHECK_OUT'
          ? 'CHECK_OUT'
          : row.appliesTo === 'CHECK_IN'
            ? 'CHECK_IN'
            : await this.inferIncidentAppliesTo(employeeId, workDate);
      const state = await this.buildIncidentState(
        employeeId,
        workDateIso,
        timezone,
        {
          incidentType: row.incidentType,
          failureCount: row.failureCount,
          appliesTo,
          branchId: row.branchId,
          branchLocationId: row.branchLocationId,
          workScheduleId: row.workScheduleId,
          lastFailedAt: new Date(row.lastFailedAt),
          lastErrorDetail: parseIncidentErrorDetail(row.lastErrorDetail),
        },
        false,
        threshold,
      );
      items.push(state);
    }

    const suggestions = items.filter((item) => item.suggestApprovalRequest);
    return {
      workDate: workDateIso,
      threshold,
      items,
      suggestions,
      eligibleIncidentTypes: suggestions.map((item) => item.incidentType),
    };
  }

  async resetAttendanceIncidents(
    employeeId: string,
    workDate: Date,
    incidentType?: AttendanceIncidentTypeDtoValue,
  ): Promise<void> {
    const model = this.prisma.attendanceIncidentCounter;
    if (!model || typeof model.updateMany !== 'function') return;
    await model.updateMany({
      where: {
        employeeId,
        workDate,
        ...(incidentType ? { incidentType } : {}),
        failureCount: { gt: 0 },
      },
      data: {
        failureCount: 0,
        resetAt: new Date(),
        lastErrorDetail: {
          recentAttemptKeys: [],
        } as unknown as Prisma.InputJsonValue,
      },
    });
  }

  async resolveBranchLocationForBranch(branchId: string): Promise<string | undefined> {
    const location = await this.prisma.branchLocation.findFirst({
      where: { branchId, isActive: true, branch: { isActive: true } },
      select: { id: true },
    });
    return location?.id;
  }

  private async safeRecordServerIncident(
    employeeId: string,
    dto: RecordAttendanceIncidentDto,
    options?: {
      locationName?: string | null;
      branchName?: string | null;
    },
  ): Promise<AttendanceIncidentState | null> {
    const model = this.prisma.attendanceIncidentCounter;
    if (!model || typeof model.findUnique !== 'function' || typeof model.upsert !== 'function') {
      return null;
    }
    try {
      return await this.recordAttendanceIncident(employeeId, dto, {
        skipEmployeeCheck: true,
        locationName: options?.locationName,
        branchName: options?.branchName,
      });
    } catch (error) {
      this.logger.warn(
        `Không thể ghi nhận bộ đếm sự cố chấm công (${dto.incidentType}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }
  }

  private async inferIncidentAppliesTo(
    employeeId: string,
    workDate: Date,
  ): Promise<AttendanceIncidentAppliesToDtoValue> {
    if (!this.prisma.attendance?.findUnique) return 'CHECK_IN';
    const attendance = await this.prisma.attendance.findUnique({
      where: { employeeId_workDate: { employeeId, workDate } },
      select: {
        sessions: {
          orderBy: { sequence: 'desc' },
          take: 1,
          select: { checkInAt: true, checkOutAt: true },
        },
      },
    });
    const latest = attendance?.sessions?.[0];
    return latest && latest.checkInAt && !latest.checkOutAt ? 'CHECK_OUT' : 'CHECK_IN';
  }

  private async buildIncidentState(
    employeeId: string,
    workDateIso: string,
    timezone: string,
    counter: {
      incidentType: AttendanceIncidentTypeDtoValue;
      failureCount: number;
      appliesTo: AttendanceIncidentAppliesToDtoValue;
      branchId: string | null;
      branchLocationId: string | null;
      workScheduleId: string | null;
      lastFailedAt: Date;
      lastErrorDetail: AttendanceIncidentErrorDetail;
    },
    deduplicated: boolean,
    configuredThreshold?: number,
  ): Promise<AttendanceIncidentState> {
    const threshold = configuredThreshold ?? (await this.companyAttendanceIncidentThreshold());
    const suggestApprovalRequest = counter.failureCount >= threshold;
    const prefill = suggestApprovalRequest
      ? await this.buildIncidentPrefill(employeeId, workDateIso, timezone, counter)
      : null;

    return {
      incidentType: counter.incidentType,
      incidentLabel: ATTENDANCE_INCIDENT_LABELS[counter.incidentType],
      workDate: workDateIso,
      appliesTo: counter.appliesTo,
      failureCount: counter.failureCount,
      threshold,
      remainingAttempts: Math.max(0, threshold - counter.failureCount),
      deduplicated,
      suggestApprovalRequest,
      lastFailedAt: counter.lastFailedAt.toISOString(),
      prefill,
    };
  }

  private async buildIncidentPrefill(
    employeeId: string,
    workDateIso: string,
    timezone: string,
    counter: {
      incidentType: AttendanceIncidentTypeDtoValue;
      failureCount: number;
      appliesTo: AttendanceIncidentAppliesToDtoValue;
      branchId: string | null;
      branchLocationId: string | null;
      workScheduleId: string | null;
      lastFailedAt: Date;
      lastErrorDetail: AttendanceIncidentErrorDetail;
    },
  ): Promise<AttendanceIncidentPrefill> {
    const suggestion = await this.manualAttendanceSuggestions(employeeId, workDateIso);

    let workScheduleId = suggestion.workScheduleId;
    let workScheduleName = suggestion.workScheduleName;
    let startTime = suggestion.startTime;
    let endTime = suggestion.endTime;
    let secondStartTime = suggestion.secondStartTime;
    let secondEndTime = suggestion.secondEndTime;
    let isSplitShift = suggestion.isSplitShift;

    if (
      counter.workScheduleId &&
      counter.workScheduleId !== suggestion.workScheduleId &&
      this.prisma.workSchedule?.findUnique
    ) {
      const explicitSchedule = await this.prisma.workSchedule.findUnique({
        where: { id: counter.workScheduleId },
        select: {
          id: true,
          name: true,
          startTime: true,
          endTime: true,
          secondStartTime: true,
          secondEndTime: true,
        },
      });
      if (explicitSchedule) {
        workScheduleId = explicitSchedule.id;
        workScheduleName = explicitSchedule.name;
        startTime = explicitSchedule.startTime;
        endTime = explicitSchedule.endTime;
        secondStartTime = explicitSchedule.secondStartTime;
        secondEndTime = explicitSchedule.secondEndTime;
        isSplitShift = Boolean(explicitSchedule.secondStartTime && explicitSchedule.secondEndTime);
      }
    }

    let branchId = suggestion.branchId;
    let branchName = suggestion.branchName;
    let branchLocationId = suggestion.branchLocationId;
    let branchLocationName: string | null = counter.lastErrorDetail.locationName ?? null;

    if (counter.branchLocationId && this.prisma.branchLocation?.findFirst) {
      const explicitLocation = await this.prisma.branchLocation.findFirst({
        where: {
          id: counter.branchLocationId,
          isActive: true,
          branch: { isActive: true },
        },
        select: {
          id: true,
          name: true,
          branchId: true,
          branch: { select: { id: true, name: true } },
        },
      });
      if (explicitLocation) {
        branchLocationId = explicitLocation.id;
        branchLocationName = explicitLocation.name;
        branchId = explicitLocation.branch?.id ?? explicitLocation.branchId;
        branchName =
          explicitLocation.branch?.name ?? counter.lastErrorDetail.branchName ?? branchName;
      }
    } else if (
      counter.branchId &&
      counter.branchId !== suggestion.branchId &&
      this.prisma.branch?.findFirst
    ) {
      const explicitBranch = await this.prisma.branch.findFirst({
        where: { id: counter.branchId, isActive: true },
        select: {
          id: true,
          name: true,
          locations: {
            where: { isActive: true },
            take: 1,
            select: { id: true, name: true },
          },
        },
      });
      if (explicitBranch) {
        branchId = explicitBranch.id;
        branchName = explicitBranch.name;
        branchLocationId = explicitBranch.locations[0]?.id ?? null;
        branchLocationName = explicitBranch.locations[0]?.name ?? null;
      }
    }

    if (branchLocationId && !branchLocationName && this.prisma.branchLocation?.findFirst) {
      const resolvedLocation = await this.prisma.branchLocation.findFirst({
        where: { id: branchLocationId },
        select: { name: true },
      });
      branchLocationName = resolvedLocation?.name ?? null;
    }

    const parts = zonedDateParts(counter.lastFailedAt, timezone);
    const proposedTime = `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(
      2,
      '0',
    )}`;
    const dateDisplay = `${String(parts.day).padStart(2, '0')}/${String(parts.month).padStart(
      2,
      '0',
    )}/${parts.year}`;
    const proposedDateTime = counter.lastFailedAt.toISOString();
    const incidentLabel = ATTENDANCE_INCIDENT_LABELS[counter.incidentType];

    const reason = this.formatIncidentReason({
      appliesTo: counter.appliesTo,
      dateDisplay,
      proposedTime,
      failureCount: counter.failureCount,
      incidentType: counter.incidentType,
      incidentLabel,
      locationName: counter.lastErrorDetail.locationName ?? branchLocationName ?? branchName,
      detail: counter.lastErrorDetail,
    });

    return {
      source: 'ATTENDANCE',
      requestType: counter.incidentType,
      incidentType: counter.incidentType,
      incidentLabel,
      workDate: workDateIso,
      appliesTo: counter.appliesTo,
      workScheduleId,
      workScheduleName,
      startTime,
      endTime,
      secondStartTime,
      secondEndTime,
      isSplitShift,
      branchId,
      branchName,
      branchLocationId,
      branchLocationName,
      targetEmployeeId: counter.incidentType === 'FACE_UNRECOGNIZED' ? employeeId : null,
      proposedTime,
      proposedDateTime,
      proposedCheckIn: counter.appliesTo === 'CHECK_IN' ? proposedDateTime : null,
      proposedCheckOut: counter.appliesTo === 'CHECK_OUT' ? proposedDateTime : null,
      reason,
    };
  }

  private formatIncidentReason(input: {
    appliesTo: AttendanceIncidentAppliesToDtoValue;
    dateDisplay: string;
    proposedTime: string;
    failureCount: number;
    incidentType: AttendanceIncidentTypeDtoValue;
    incidentLabel: string;
    locationName: string | null;
    detail: AttendanceIncidentErrorDetail;
  }): string {
    const actionLabel = input.appliesTo === 'CHECK_OUT' ? 'Chấm công ra' : 'Chấm công vào';
    let detailSuffix = '';
    if (
      input.incidentType === 'OUTSIDE_GEOFENCE' &&
      input.detail.distanceMeters !== null &&
      input.detail.distanceMeters !== undefined
    ) {
      const dist = Math.round(input.detail.distanceMeters);
      const radiusPart =
        input.detail.radiusMeters !== null && input.detail.radiusMeters !== undefined
          ? `, bán kính cho phép ${Math.round(input.detail.radiusMeters)}m`
          : '';
      const locPart = input.locationName ? ` ${input.locationName}` : '';
      detailSuffix = ` (cách điểm chấm${locPart} ${dist}m${radiusPart})`;
    } else if (input.detail.errorMessage) {
      detailSuffix = ` (${input.detail.errorMessage})`;
    }

    return `${actionLabel} ngày ${input.dateDisplay} lúc ${input.proposedTime} gặp sự cố ${input.failureCount} lần liên tiếp: ${input.incidentLabel}${detailSuffix}.`;
  }

  async manualAttendanceSuggestions(
    employeeId: string,
    workDateIso?: string,
  ): Promise<ManualAttendanceSuggestion> {
    const timezone = await this.companyTimezone();
    let workDate: Date;
    if (workDateIso) {
      const normalized = workDateIso.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized))
        throw new BadRequestException('Ngày làm việc phải có định dạng YYYY-MM-DD');
      workDate = workDateFromIsoDate(normalized);
      if (Number.isNaN(workDate.getTime()) || workDate.toISOString().slice(0, 10) !== normalized)
        throw new BadRequestException('Ngày làm việc không hợp lệ');
    } else {
      workDate = workDateInTimeZone(new Date(), timezone);
    }

    const [resolved, roster, employee, locations] = await Promise.all([
      this.scheduleResolver.resolve(employeeId, workDate),
      this.prisma.employeeDailySchedule.findUnique({
        where: { employeeId_workDate: { employeeId, workDate } },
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
              sequence: true,
              branchId: true,
              branch: { select: { id: true, name: true } },
            },
          },
        },
      }),
      this.prisma.employee.findFirst({
        where: { id: employeeId, deletedAt: null },
        select: {
          primaryBranchId: true,
          primaryBranch: { select: { id: true, name: true } },
        },
      }),
      this.eligibleLocations(employeeId),
    ]);

    const effectiveSchedule = roster?.workSchedule ?? resolved?.workSchedule ?? null;
    const isSplitShift = Boolean(
      effectiveSchedule?.secondStartTime && effectiveSchedule?.secondEndTime,
    );

    const primarySegment = roster?.segments[0];
    const secondSegment = roster?.segments[1];

    const preferredBranchId = primarySegment?.branchId ?? employee?.primaryBranchId ?? null;
    const matchedPrimaryLocation =
      (preferredBranchId
        ? locations.find((location) => location.branchId === preferredBranchId)
        : undefined) ?? locations.find((location) => location.isPrimaryBranch);

    const branchId = preferredBranchId ?? matchedPrimaryLocation?.branchId ?? null;
    const branchName =
      primarySegment?.branch?.name ??
      (branchId && employee?.primaryBranch?.id === branchId ? employee.primaryBranch.name : null) ??
      (branchId
        ? (locations.find((location) => location.branchId === branchId)?.branchName ?? null)
        : null);
    const branchLocationId = matchedPrimaryLocation?.id ?? null;

    const secondBranchId = secondSegment?.branchId ?? (isSplitShift ? branchId : null);
    const secondBranchName = secondBranchId
      ? (secondSegment?.branch?.name ??
        (secondBranchId === branchId
          ? branchName
          : (locations.find((location) => location.branchId === secondBranchId)?.branchName ??
            null)))
      : null;
    const secondBranchLocationId = secondBranchId
      ? (locations.find((location) => location.branchId === secondBranchId)?.id ?? null)
      : null;

    return {
      workDate: workDate.toISOString().slice(0, 10),
      workScheduleId: effectiveSchedule?.id ?? null,
      workScheduleName: effectiveSchedule?.name ?? null,
      startTime: effectiveSchedule?.startTime ?? null,
      endTime: effectiveSchedule?.endTime ?? null,
      secondStartTime: effectiveSchedule?.secondStartTime ?? null,
      secondEndTime: effectiveSchedule?.secondEndTime ?? null,
      isSplitShift,
      branchId,
      branchName,
      branchLocationId,
      secondBranchId,
      secondBranchName,
      secondBranchLocationId,
    };
  }

  async pendingApprovals(branchIds?: string[]) {
    const [legacyRecords, exceptionRequests] = await Promise.all([
      this.prisma.attendance.findMany({
        where: {
          approvalStatus: 'PENDING',
          ...(branchIds ? { employee: this.branchEmployeeWhere(branchIds) } : {}),
        },
        include: {
          employee: {
            select: {
              id: true,
              fullName: true,
              employeeNo: true,
              employmentType: true,
            },
          },
          sessions: {
            select: {
              id: true,
              sequence: true,
              checkInAt: true,
              checkOutAt: true,
              checkInLocationId: true,
              checkOutLocationId: true,
              checkOutUpdateCount: true,
              source: true,
              editedById: true,
              editedAt: true,
            },
            orderBy: { sequence: 'asc' },
          },
        },
        orderBy: { createdAt: 'asc' },
        take: 200,
      }),
      typeof this.prisma.attendanceExceptionRequest?.findMany === 'function'
        ? this.prisma.attendanceExceptionRequest.findMany({
            where: {
              status: { in: ['PENDING', 'NEEDS_MORE_INFO'] },
              ...(branchIds ? { employee: this.branchEmployeeWhere(branchIds) } : {}),
            },
            include: {
              employee: {
                select: {
                  id: true,
                  fullName: true,
                  employeeNo: true,
                  employmentType: true,
                },
              },
              branchLocation: {
                select: { id: true, branch: { select: { name: true } } },
              },
            },
            orderBy: { createdAt: 'asc' },
            take: 200,
          })
        : Promise.resolve([]),
    ]);
    const locationIds = legacyRecords
      .flatMap((record) =>
        record.sessions.flatMap((session) => [
          session.checkInLocationId,
          session.checkOutLocationId,
        ]),
      )
      .filter((id): id is string => Boolean(id));
    const locations = locationIds.length
      ? await this.prisma.branchLocation.findMany({
          where: { id: { in: locationIds } },
          select: { id: true, branch: { select: { name: true } } },
        })
      : [];
    const branchByLocation = new Map(
      locations.map((location) => [location.id, location.branch.name]),
    );
    const legacyFormatted = await Promise.all(
      legacyRecords.map(async (record) => {
        const branchName = [
          ...new Set(
            record.sessions
              .flatMap((session) => [
                branchByLocation.get(session.checkInLocationId ?? ''),
                branchByLocation.get(session.checkOutLocationId ?? ''),
              ])
              .filter((name): name is string => Boolean(name)),
          ),
        ].join(', ');
        const { approvalEvidencePhotoUrls, ...safeRecord } = this.withoutAuditPhotoKeys(record);
        const approvalUpdate = (record.approvalUpdate ?? {}) as unknown as AttendanceApprovalUpdate;
        return {
          ...safeRecord,
          approvalReasons:
            approvalUpdate.items?.map((item) => item.type) ??
            (record.exceptionType ? [record.exceptionType] : []),
          approvalItems:
            approvalUpdate.items ??
            (record.exceptionType
              ? [{ type: record.exceptionType, decision: 'PENDING' as const }]
              : []),
          attendanceBranchName: branchName ?? null,
          approvalEvidencePhotos: await Promise.all(
            approvalEvidencePhotoUrls.map((key) =>
              /^https?:\/\//i.test(key)
                ? Promise.resolve(key)
                : this.storage.presignedDownload(key),
            ),
          ),
        };
      }),
    );
    const exceptionFormatted = await Promise.all(
      exceptionRequests.map(async (exc) => {
        const payload = (exc.payload ?? {}) as unknown as AttendanceApprovalUpdate;
        return {
          id: exc.id,
          employeeId: exc.employeeId,
          workDate: exc.workDate,
          checkInAt: exc.proposedCheckIn,
          checkOutAt: exc.proposedCheckOut,
          status: 'ABSENT' as const,
          approvalStatus: 'PENDING' as const,
          exceptionType: exc.exceptionType,
          approvalRequestNote: exc.note,
          approvalUpdate: payload,
          manualWorkScheduleId: exc.workScheduleId,
          manualWorkScheduleName: exc.workScheduleName,
          approvalReviewedAt: exc.reviewedAt,
          approvalReviewedById: exc.reviewedById,
          approvalReviewNote: exc.reviewNote,
          createdAt: exc.createdAt,
          employee: exc.employee,
          sessions: [],
          approvalReasons: payload.items?.map((item) => item.type) ?? [exc.exceptionType],
          approvalItems: payload.items ?? [
            { type: exc.exceptionType, decision: 'PENDING' as const },
          ],
          attendanceBranchName: exc.branchLocation?.branch?.name ?? null,
          approvalEvidencePhotos: await Promise.all(
            (exc.evidencePhotoUrls ?? []).map((key) =>
              /^https?:\/\//i.test(key)
                ? Promise.resolve(key)
                : this.storage.presignedDownload(key),
            ),
          ),
        };
      }),
    );
    return [...exceptionFormatted, ...legacyFormatted].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
  }

  async reviewApproval(
    id: string,
    dto: ReviewAttendanceDto,
    ctx: AuditContext,
    branchIds?: string[],
  ) {
    const existingException =
      typeof this.prisma.attendanceExceptionRequest?.findUnique === 'function'
        ? await this.prisma.attendanceExceptionRequest.findUnique({
            where: { id },
            include: {
              employee: { select: { id: true, fullName: true, employeeNo: true } },
            },
          })
        : null;

    if (existingException) {
      return this.reviewExceptionRequest(existingException, dto, ctx, branchIds);
    }

    const before = await this.prisma.attendance.findUniqueOrThrow({
      where: { id },
    });
    await this.assertWorkDateIsEditable(before.workDate);
    if (branchIds) await this.assertEmployeeInBranches(before.employeeId, branchIds);
    await this.assertPayslipEditableForDate(before.workDate, [before.employeeId]);
    if (dto.cancelApproval) {
      if (!['APPROVED', 'REJECTED'].includes(before.approvalStatus))
        throw new BadRequestException('Chỉ phiếu đã duyệt hoặc từ chối mới có thể duyệt lại');
      const wasApproved = before.approvalStatus === 'APPROVED';
      const approvalUpdate = (before.approvalUpdate ?? {}) as unknown as AttendanceApprovalUpdate;
      const items = approvalUpdate.items?.map((item) =>
        item.fromCorrectionId || item.source === 'CORRECTION'
          ? item
          : {
              ...item,
              decision: 'PENDING' as const,
            },
      );
      const pendingUpdate: AttendanceApprovalUpdate = {
        ...approvalUpdate,
        ...(items ? { items } : {}),
      };
      delete pendingUpdate.reviewState;
      // Hard Invariant 1: Only change approval state metadata — never mutate Attendance punches or schedule columns.
      const record = await this.prisma.attendance.update({
        where: { id },
        data: {
          approvalStatus: 'PENDING',
          approvalReviewedAt: null,
          approvalReviewedById: null,
          approvalReviewNote: dto.note ?? null,
          approvalUpdate: pendingUpdate as Prisma.InputJsonValue,
        },
      });
      await this.audit.record({
        action: 'UPDATE',
        entity: 'AttendanceApprovalRequest',
        entityId: id,
        before: { approvalStatus: before.approvalStatus },
        after: {
          approvalStatus: 'PENDING',
          action: 'CANCEL_APPROVAL',
          operation: 'CANCEL_APPROVAL',
          note: dto.note,
        },
        ctx,
      });
      if (typeof this.notifications?.notifyEmployee === 'function') {
        const workDateStr = before.workDate.toISOString().slice(0, 10);
        await this.notifications.notifyEmployee(before.employeeId, {
          type: 'ATTENDANCE_APPROVAL_CANCELLED',
          title: 'Phiếu chấm công được mở duyệt lại',
          body: `Phiếu chấm công ngày ${workDateStr} đã được chuyển về trạng thái chờ duyệt lại${dto.note ? `: ${dto.note}` : ''}`,
          data: {
            attendanceId: id,
            actionUrl: `/dashboard/phe-duyet?attendanceId=${id}`,
          },
        });
      }
      if (wasApproved) {
        await this.safeMarkPayslipNeedsRecalc(
          [before.employeeId],
          before.workDate,
          'attendance:cancel-approval',
        );
      }
      return this.withoutAuditPhotoKeys(record);
    }
    if (before.approvalStatus !== 'PENDING')
      throw new BadRequestException('Yêu cầu này đã được xử lý');
    const approvalUpdate = (before.approvalUpdate ?? {}) as unknown as AttendanceApprovalUpdate;
    const approvalReasons =
      approvalUpdate.items?.map((item) => item.type) ??
      (before.exceptionType ? [before.exceptionType] : []);
    const priorItems: NonNullable<AttendanceApprovalUpdate['items']> =
      approvalUpdate.items ??
      approvalReasons.map((type) => ({
        type,
        decision: 'PENDING' as const,
      }));
    const isCorrectionShadowItem = (item: {
      type: string;
      fromCorrectionId?: string;
      source?: string;
    }) => Boolean(item.fromCorrectionId || item.source === 'CORRECTION');
    const overtimeItem = priorItems.find(
      (item) => item.type === 'OVERTIME' && !isCorrectionShadowItem(item),
    );
    const wrongScheduleItem = priorItems.find(
      (item) => item.type === 'WRONG_SCHEDULE' && !isCorrectionShadowItem(item),
    );
    const resolvedOvertimeManualTimes =
      overtimeItem && (dto.manualScheduleTimes || overtimeItem.manualScheduleTimes)
        ? this.normalizeManualScheduleTimes(
            dto.manualScheduleTimes ?? overtimeItem.manualScheduleTimes!,
          )
        : undefined;
    const resolvedWrongScheduleManualTimes =
      wrongScheduleItem &&
      !dto.workScheduleId &&
      (dto.manualScheduleTimes ||
        (!wrongScheduleItem.workScheduleId && wrongScheduleItem.manualScheduleTimes))
        ? this.normalizeManualScheduleTimes(
            (dto.manualScheduleTimes ?? wrongScheduleItem.manualScheduleTimes)!,
          )
        : undefined;
    if (
      dto.decision === 'APPROVED' &&
      overtimeItem &&
      !resolvedOvertimeManualTimes &&
      dto.overtimeApprovedMinutes === undefined
    )
      throw new BadRequestException('Hãy nhập số phút làm thêm được duyệt');
    const approvedOvertimeMinutes = dto.overtimeApprovedMinutes;
    if (
      overtimeItem &&
      !resolvedOvertimeManualTimes &&
      approvedOvertimeMinutes !== undefined &&
      (!Number.isInteger(approvedOvertimeMinutes) ||
        approvedOvertimeMinutes < 0 ||
        approvedOvertimeMinutes > 1440)
    )
      throw new BadRequestException('Số phút làm thêm được duyệt không hợp lệ');
    const items = priorItems.map((item) => {
      if (!dto.decision || isCorrectionShadowItem(item)) return item;
      const proposedTimesChanges = isInOutPunchProposableType(item.type)
        ? {
            ...(dto.proposedCheckIn ? { proposedCheckIn: dto.proposedCheckIn } : {}),
            ...(dto.proposedCheckOut ? { proposedCheckOut: dto.proposedCheckOut } : {}),
            ...(dto.proposedCheckIn2 ? { proposedCheckIn2: dto.proposedCheckIn2 } : {}),
            ...(dto.proposedCheckOut2 ? { proposedCheckOut2: dto.proposedCheckOut2 } : {}),
          }
        : item.type === 'LATE_ARRIVAL' && dto.proposedCheckIn
          ? { proposedCheckIn: dto.proposedCheckIn }
          : {};
      const changes =
        item.type === 'MISSED_PUNCH'
          ? {
              ...proposedTimesChanges,
              ...(dto.missingPunchPenalty !== undefined
                ? { missingPunchPenalty: dto.missingPunchPenalty }
                : {}),
            }
          : item.type === 'WRONG_SCHEDULE'
            ? {
                ...(resolvedWrongScheduleManualTimes
                  ? {
                      manualScheduleTimes: resolvedWrongScheduleManualTimes,
                      workScheduleId: undefined,
                      workScheduleName: undefined,
                    }
                  : dto.workScheduleId
                    ? { workScheduleId: dto.workScheduleId, manualScheduleTimes: undefined }
                    : {}),
                ...(dto.workScheduleBranchIds
                  ? { workScheduleBranchIds: dto.workScheduleBranchIds }
                  : {}),
              }
            : ['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(
                  item.type,
                ) && dto.branchLocationId
              ? { ...proposedTimesChanges, branchLocationId: dto.branchLocationId }
              : item.type === 'FACE_UNRECOGNIZED' && dto.targetEmployeeId
                ? { ...proposedTimesChanges, targetEmployeeId: dto.targetEmployeeId }
                : item.type === 'OVERTIME' && resolvedOvertimeManualTimes
                  ? {
                      manualScheduleTimes: resolvedOvertimeManualTimes,
                    }
                  : item.type === 'OVERTIME' && approvedOvertimeMinutes !== undefined
                    ? {
                        overtimeApprovedMinutes: approvedOvertimeMinutes,
                      }
                    : proposedTimesChanges;
      return {
        ...item,
        ...changes,
        decision: dto.decision === 'NEEDS_MORE_INFO' ? ('PENDING' as const) : dto.decision,
        note: dto.note,
      };
    });
    if (!dto.decision) throw new BadRequestException('Hãy duyệt hoặc từ chối ít nhất một mục');
    const reviewableItems = items.filter((item) => !isCorrectionShadowItem(item));
    const effectiveItems = reviewableItems.length ? reviewableItems : items;
    const approvedReasons = new Set(
      effectiveItems.filter((item) => item.decision === 'APPROVED').map((item) => item.type),
    );
    const approvedMissedPunch = effectiveItems.find(
      (item) => item.type === 'MISSED_PUNCH' && item.decision === 'APPROVED',
    );
    if (
      approvedMissedPunch?.missingPunchPenalty !== undefined &&
      (!Number.isFinite(approvedMissedPunch.missingPunchPenalty) ||
        approvedMissedPunch.missingPunchPenalty < 0)
    )
      throw new BadRequestException('Mức phạt quên chấm không hợp lệ');
    if (approvedMissedPunch && approvedMissedPunch.missingPunchPenalty === undefined) {
      const policy = await this.resolvePolicyForEmployee(before.employeeId);
      approvedMissedPunch.missingPunchPenalty = policy.missingPunchPenalty;
    }
    const hasPendingItems = effectiveItems.some((item) => item.decision === 'PENDING');
    const overallDecision = hasPendingItems
      ? 'PENDING'
      : approvedReasons.size
        ? 'APPROVED'
        : 'REJECTED';
    const approvedItem = (type: string) =>
      effectiveItems.find((item) => item.type === type && item.decision === 'APPROVED');
    const targetEmployeeId =
      approvedItem('FACE_UNRECOGNIZED')?.targetEmployeeId ?? approvalUpdate.targetEmployeeId;
    const branchLocationId =
      (
        approvedItem('GPS_UNAVAILABLE') ??
        approvedItem('GPS_PERMISSION_DENIED') ??
        approvedItem('OUTSIDE_GEOFENCE')
      )?.branchLocationId ?? approvalUpdate.branchLocationId;
    const approvedWrongScheduleItem = approvedItem('WRONG_SCHEDULE');
    const approvedWrongScheduleManualTimes = approvedWrongScheduleItem?.manualScheduleTimes;
    const workScheduleId = approvedWrongScheduleManualTimes
      ? undefined
      : (approvedWrongScheduleItem?.workScheduleId ?? approvalUpdate.workScheduleId);
    const reviewedApprovalUpdate: AttendanceApprovalUpdate = {
      ...approvalUpdate,
      items,
    };
    if (dto.decision === 'NEEDS_MORE_INFO') reviewedApprovalUpdate.reviewState = 'NEEDS_MORE_INFO';
    else delete reviewedApprovalUpdate.reviewState;

    if (
      approvedReasons.has('FACE_UNRECOGNIZED') &&
      targetEmployeeId &&
      targetEmployeeId !== before.employeeId
    ) {
      await this.assertPayslipEditableForDate(before.workDate, [targetEmployeeId]);
    }
    // Read-only validation before recording approval status (Hard Invariant 1: NEVER mutate Attendance punches/sessions/roster)
    if (approvedReasons.size) {
      if (
        (approvedReasons.has('GPS_UNAVAILABLE') ||
          approvedReasons.has('GPS_PERMISSION_DENIED') ||
          approvedReasons.has('OUTSIDE_GEOFENCE')) &&
        branchLocationId
      ) {
        const location = await this.prisma.branchLocation.findFirst({
          where: {
            id: branchLocationId,
            isActive: true,
            branch: { isActive: true },
          },
          select: { id: true },
        });
        if (!location) throw new BadRequestException('Điểm chấm công đã chọn không còn hoạt động');
      }
      if (
        approvedReasons.has('WRONG_SCHEDULE') &&
        workScheduleId &&
        !approvedWrongScheduleManualTimes
      ) {
        const workSchedule = await this.prisma.workSchedule.findUnique({
          where: { id: workScheduleId },
          select: { id: true },
        });
        if (!workSchedule) throw new BadRequestException('Ca làm đã chọn không còn tồn tại');
      }
    }

    const record = await this.prisma.attendance.update({
      where: { id },
      data: {
        approvalStatus: overallDecision,
        approvalReviewedAt: hasPendingItems ? null : new Date(),
        approvalReviewedById: hasPendingItems ? null : ctx.actorId,
        approvalReviewNote: dto.note ?? null,
        approvalUpdate: reviewedApprovalUpdate as Prisma.InputJsonValue,
      },
      include: {
        employee: { select: { id: true, fullName: true, employeeNo: true } },
      },
    });
    await this.audit.record({
      action:
        overallDecision === 'PENDING'
          ? 'UPDATE'
          : overallDecision === 'APPROVED'
            ? 'APPROVE'
            : 'REJECT',
      entity: 'AttendanceApprovalRequest',
      entityId: id,
      before: { approvalStatus: before.approvalStatus },
      after: {
        approvalStatus: overallDecision,
        action: dto.decision,
        operation:
          dto.decision === 'APPROVED'
            ? 'APPROVE'
            : dto.decision === 'REJECTED'
              ? 'REJECT'
              : 'NEEDS_MORE_INFO',
        items,
        note: dto.note,
      },
      ctx,
    });
    if (typeof this.notifications?.notifyEmployee === 'function') {
      const workDateStr = before.workDate.toISOString().slice(0, 10);
      const effectiveDecision =
        dto.decision === 'NEEDS_MORE_INFO' ? 'NEEDS_MORE_INFO' : overallDecision;
      const notifType =
        effectiveDecision === 'APPROVED'
          ? 'ATTENDANCE_APPROVAL_APPROVED'
          : effectiveDecision === 'REJECTED'
            ? 'ATTENDANCE_APPROVAL_REJECTED'
            : 'ATTENDANCE_APPROVAL_NEEDS_MORE_INFO';
      const notifTitle =
        effectiveDecision === 'APPROVED'
          ? 'Yêu cầu chấm công đã được duyệt'
          : effectiveDecision === 'REJECTED'
            ? 'Yêu cầu chấm công bị từ chối'
            : 'Yêu cầu chấm công cần bổ sung';
      const notifBody =
        effectiveDecision === 'APPROVED'
          ? `Yêu cầu chấm công ngày ${workDateStr} của bạn đã được duyệt`
          : effectiveDecision === 'REJECTED'
            ? `Yêu cầu chấm công ngày ${workDateStr} bị từ chối${dto.note ? `: ${dto.note}` : ''}`
            : `Vui lòng bổ sung thông tin cho yêu cầu chấm công ngày ${workDateStr}${dto.note ? `: ${dto.note}` : ''}`;
      await this.notifications.notifyEmployee(before.employeeId, {
        type: notifType,
        title: notifTitle,
        body: notifBody,
        data: {
          attendanceId: id,
          actionUrl: `/dashboard/phe-duyet?attendanceId=${id}`,
        },
      });
    }
    if (overallDecision === 'APPROVED') {
      const effectiveEmployeeId =
        approvedReasons.has('FACE_UNRECOGNIZED') && targetEmployeeId
          ? targetEmployeeId
          : before.employeeId;
      await this.safeEnsurePayslipDraft(
        effectiveEmployeeId,
        before.workDate,
        'attendance:review-approval',
      );
      if (effectiveEmployeeId !== before.employeeId) {
        await this.safeMarkPayslipNeedsRecalc(
          [before.employeeId],
          before.workDate,
          'attendance:review-approval-reassigned',
        );
      }
    } else {
      await this.safeMarkPayslipNeedsRecalc(
        [before.employeeId],
        before.workDate,
        'attendance:review-approval',
      );
    }
    return this.withoutAuditPhotoKeys(record);
  }

  private async reviewExceptionRequest(
    before: {
      id: string;
      employeeId: string;
      attendanceId: string | null;
      workDate: Date;
      action: string;
      exceptionType: string;
      isManualAttendance: boolean;
      appliesTo: string | null;
      status: 'PENDING' | 'NEEDS_MORE_INFO' | 'APPROVED' | 'REJECTED';
      note: string;
      proposedCheckIn: Date | null;
      proposedCheckOut: Date | null;
      proposedCheckIn2: Date | null;
      proposedCheckOut2: Date | null;
      workScheduleId: string | null;
      workScheduleName: string | null;
      workScheduleBranchIds: string[];
      manualScheduleTimes: Prisma.JsonValue | null;
      branchLocationId: string | null;
      targetEmployeeId: string | null;
      overtimeMinutes: number | null;
      overtimeApprovedMinutes: number | null;
      missingPunchPenalty: number | null;
      payload: Prisma.JsonValue | null;
      employee: { id: string; fullName: string; employeeNo: string };
    },
    dto: ReviewAttendanceDto,
    ctx: AuditContext,
    branchIds?: string[],
  ) {
    await this.assertWorkDateIsEditable(before.workDate);
    if (branchIds) await this.assertEmployeeInBranches(before.employeeId, branchIds);
    await this.assertPayslipEditableForDate(before.workDate, [before.employeeId]);

    if (dto.cancelApproval) {
      if (!['APPROVED', 'REJECTED'].includes(before.status)) {
        throw new BadRequestException('Chỉ phiếu đã duyệt hoặc từ chối mới có thể duyệt lại');
      }
      const wasApproved = before.status === 'APPROVED';
      const updated = await this.prisma.attendanceExceptionRequest.update({
        where: { id: before.id },
        data: {
          status: 'PENDING',
          reviewedAt: null,
          reviewedById: null,
          reviewNote: dto.note ?? null,
          overtimeApprovedMinutes: null,
        },
      });
      await this.audit.record({
        action: 'UPDATE',
        entity: 'AttendanceApprovalRequest',
        entityId: before.id,
        before: { approvalStatus: before.status },
        after: {
          approvalStatus: 'PENDING',
          action: 'CANCEL_APPROVAL',
          operation: 'CANCEL_APPROVAL',
          note: dto.note,
        },
        ctx,
      });
      if (typeof this.notifications?.notifyEmployee === 'function') {
        const workDateStr = before.workDate.toISOString().slice(0, 10);
        await this.notifications.notifyEmployee(before.employeeId, {
          type: 'ATTENDANCE_APPROVAL_CANCELLED',
          title: 'Phiếu chấm công được mở duyệt lại',
          body: `Phiếu chấm công ngày ${workDateStr} đã được chuyển về trạng thái chờ duyệt lại${dto.note ? `: ${dto.note}` : ''}`,
          data: {
            attendanceId: before.id,
            actionUrl: `/dashboard/phe-duyet?attendanceId=${before.id}`,
          },
        });
      }
      if (wasApproved) {
        const affectedIds = [before.employeeId];
        if (before.targetEmployeeId && before.targetEmployeeId !== before.employeeId) {
          affectedIds.push(before.targetEmployeeId);
        }
        await this.safeMarkPayslipNeedsRecalc(
          affectedIds,
          before.workDate,
          'attendance:cancel-approval',
        );
      }
      return {
        id: updated.id,
        employeeId: updated.employeeId,
        workDate: updated.workDate,
        approvalStatus: 'PENDING' as const,
        exceptionType: updated.exceptionType,
        approvalReviewNote: updated.reviewNote,
        approvalUpdate: updated.payload,
        employee: before.employee,
      };
    }

    if (!['PENDING', 'NEEDS_MORE_INFO'].includes(before.status)) {
      throw new BadRequestException('Yêu cầu này đã được xử lý');
    }
    if (!dto.decision) throw new BadRequestException('Hãy duyệt hoặc từ chối ít nhất một mục');

    const isOvertime = before.exceptionType === 'OVERTIME';
    const isWrongSchedule = before.exceptionType === 'WRONG_SCHEDULE';
    const existingManualTimes =
      before.manualScheduleTimes &&
      typeof before.manualScheduleTimes === 'object' &&
      !Array.isArray(before.manualScheduleTimes)
        ? (before.manualScheduleTimes as unknown as {
            startTime: string;
            endTime: string;
            secondStartTime?: string | null;
            secondEndTime?: string | null;
          })
        : undefined;
    const resolvedManualTimes =
      (isOvertime || isWrongSchedule) && (dto.manualScheduleTimes || existingManualTimes)
        ? this.normalizeManualScheduleTimes((dto.manualScheduleTimes ?? existingManualTimes)!)
        : undefined;

    if (
      dto.decision === 'APPROVED' &&
      isOvertime &&
      !resolvedManualTimes &&
      dto.overtimeApprovedMinutes === undefined
    ) {
      throw new BadRequestException('Hãy nhập số phút làm thêm được duyệt');
    }

    const nextWorkScheduleId =
      isWrongSchedule && resolvedManualTimes
        ? null
        : (dto.workScheduleId ?? before.workScheduleId ?? null);
    let nextWorkScheduleName =
      isWrongSchedule && resolvedManualTimes ? 'Thủ công' : before.workScheduleName;
    if (dto.decision === 'APPROVED' && nextWorkScheduleId) {
      const ws = await this.prisma.workSchedule.findUnique({
        where: { id: nextWorkScheduleId },
        select: { id: true, name: true },
      });
      if (!ws) throw new BadRequestException('Ca làm đã chọn không còn tồn tại');
      nextWorkScheduleName = ws.name;
    }

    const nextBranchLocationId = dto.branchLocationId ?? before.branchLocationId ?? null;
    if (
      dto.decision === 'APPROVED' &&
      ['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(
        before.exceptionType,
      ) &&
      nextBranchLocationId
    ) {
      const loc = await this.prisma.branchLocation.findFirst({
        where: { id: nextBranchLocationId, isActive: true, branch: { isActive: true } },
        select: { id: true },
      });
      if (!loc) throw new BadRequestException('Điểm chấm công đã chọn không còn hoạt động');
    }

    const nextTargetEmployeeId = dto.targetEmployeeId ?? before.targetEmployeeId ?? null;
    if (
      dto.decision === 'APPROVED' &&
      before.exceptionType === 'FACE_UNRECOGNIZED' &&
      nextTargetEmployeeId &&
      nextTargetEmployeeId !== before.employeeId
    ) {
      await this.assertPayslipEditableForDate(before.workDate, [nextTargetEmployeeId]);
    }

    let nextMissingPunchPenalty =
      dto.missingPunchPenalty !== undefined ? dto.missingPunchPenalty : before.missingPunchPenalty;
    if (
      dto.decision === 'APPROVED' &&
      before.exceptionType === 'MISSED_PUNCH' &&
      nextMissingPunchPenalty === null
    ) {
      const policy = await this.resolvePolicyForEmployee(before.employeeId);
      nextMissingPunchPenalty = policy.missingPunchPenalty;
    }

    const nextOvertimeApprovedMinutes =
      dto.decision === 'APPROVED' && isOvertime && !resolvedManualTimes
        ? (dto.overtimeApprovedMinutes ?? before.overtimeMinutes ?? 0)
        : before.overtimeApprovedMinutes;

    const updated = await this.prisma.attendanceExceptionRequest.update({
      where: { id: before.id },
      data: {
        status: dto.decision,
        reviewedAt: dto.decision === 'NEEDS_MORE_INFO' ? null : new Date(),
        reviewedById: dto.decision === 'NEEDS_MORE_INFO' ? null : ctx.actorId,
        reviewNote: dto.note ?? null,
        proposedCheckIn: dto.proposedCheckIn
          ? new Date(dto.proposedCheckIn)
          : before.proposedCheckIn,
        proposedCheckOut: dto.proposedCheckOut
          ? new Date(dto.proposedCheckOut)
          : before.proposedCheckOut,
        proposedCheckIn2: dto.proposedCheckIn2
          ? new Date(dto.proposedCheckIn2)
          : before.proposedCheckIn2,
        proposedCheckOut2: dto.proposedCheckOut2
          ? new Date(dto.proposedCheckOut2)
          : before.proposedCheckOut2,
        workScheduleId: nextWorkScheduleId,
        workScheduleName: nextWorkScheduleName,
        workScheduleBranchIds: dto.workScheduleBranchIds ?? before.workScheduleBranchIds,
        manualScheduleTimes: resolvedManualTimes
          ? (resolvedManualTimes as unknown as Prisma.InputJsonValue)
          : before.manualScheduleTimes === null
            ? Prisma.JsonNull
            : (before.manualScheduleTimes as Prisma.InputJsonValue),
        branchLocationId: nextBranchLocationId,
        targetEmployeeId: nextTargetEmployeeId,
        overtimeApprovedMinutes: nextOvertimeApprovedMinutes,
        missingPunchPenalty: nextMissingPunchPenalty,
      },
    });

    await this.audit.record({
      action:
        dto.decision === 'APPROVED' ? 'APPROVE' : dto.decision === 'REJECTED' ? 'REJECT' : 'UPDATE',
      entity: 'AttendanceApprovalRequest',
      entityId: before.id,
      before: { approvalStatus: before.status },
      after: {
        approvalStatus: dto.decision,
        action: dto.decision,
        operation:
          dto.decision === 'APPROVED'
            ? 'APPROVE'
            : dto.decision === 'REJECTED'
              ? 'REJECT'
              : 'NEEDS_MORE_INFO',
        note: dto.note,
      },
      ctx,
    });

    if (typeof this.notifications?.notifyEmployee === 'function') {
      const workDateStr = before.workDate.toISOString().slice(0, 10);
      const notifType =
        dto.decision === 'APPROVED'
          ? 'ATTENDANCE_APPROVAL_APPROVED'
          : dto.decision === 'REJECTED'
            ? 'ATTENDANCE_APPROVAL_REJECTED'
            : 'ATTENDANCE_APPROVAL_NEEDS_MORE_INFO';
      const notifTitle =
        dto.decision === 'APPROVED'
          ? 'Yêu cầu chấm công đã được duyệt'
          : dto.decision === 'REJECTED'
            ? 'Yêu cầu chấm công bị từ chối'
            : 'Yêu cầu chấm công cần bổ sung';
      const notifBody =
        dto.decision === 'APPROVED'
          ? `Yêu cầu chấm công ngày ${workDateStr} của bạn đã được duyệt`
          : dto.decision === 'REJECTED'
            ? `Yêu cầu chấm công ngày ${workDateStr} bị từ chối${dto.note ? `: ${dto.note}` : ''}`
            : `Vui lòng bổ sung thông tin cho yêu cầu chấm công ngày ${workDateStr}${dto.note ? `: ${dto.note}` : ''}`;
      await this.notifications.notifyEmployee(before.employeeId, {
        type: notifType,
        title: notifTitle,
        body: notifBody,
        data: {
          attendanceId: before.id,
          actionUrl: `/dashboard/phe-duyet?attendanceId=${before.id}`,
        },
      });
    }

    if (dto.decision === 'APPROVED') {
      const effectiveEmpId =
        before.exceptionType === 'FACE_UNRECOGNIZED' && nextTargetEmployeeId
          ? nextTargetEmployeeId
          : before.employeeId;
      await this.safeEnsurePayslipDraft(
        effectiveEmpId,
        before.workDate,
        'attendance:review-approval',
      );
      const recalcIds = [effectiveEmpId];
      if (effectiveEmpId !== before.employeeId) recalcIds.push(before.employeeId);
      await this.safeMarkPayslipNeedsRecalc(
        recalcIds,
        before.workDate,
        'attendance:review-approval',
      );
    } else {
      await this.safeMarkPayslipNeedsRecalc(
        [before.employeeId],
        before.workDate,
        'attendance:review-approval',
      );
    }

    return {
      id: updated.id,
      employeeId: updated.employeeId,
      workDate: updated.workDate,
      approvalStatus: updated.status === 'NEEDS_MORE_INFO' ? 'PENDING' : updated.status,
      exceptionType: updated.exceptionType,
      latePenaltyWaived: updated.status === 'APPROVED' && updated.exceptionType === 'LATE_ARRIVAL',
      overtimeApprovedMinutes: updated.overtimeApprovedMinutes,
      missingPunchPenalty: updated.missingPunchPenalty,
      approvalReviewNote: updated.reviewNote,
      approvalReviewedAt: updated.reviewedAt,
      approvalReviewedById: updated.reviewedById,
      approvalUpdate: updated.payload,
      employee: before.employee,
    };
  }

  async removeApprovalRequest(id: string, ctx: AuditContext) {
    const existingException =
      typeof this.prisma.attendanceExceptionRequest?.findUnique === 'function'
        ? await this.prisma.attendanceExceptionRequest.findUnique({
            where: { id },
            select: {
              id: true,
              employeeId: true,
              workDate: true,
              status: true,
              isManualAttendance: true,
              photoUrl: true,
              evidencePhotoUrls: true,
            },
          })
        : null;

    if (existingException) {
      await this.assertWorkDateIsEditable(existingException.workDate);
      await this.assertPayslipEditableForDate(existingException.workDate, [
        existingException.employeeId,
      ]);
      const photoKeys = [
        ...new Set(
          [existingException.photoUrl, ...(existingException.evidencePhotoUrls ?? [])].filter(
            (key): key is string =>
              typeof key === 'string' && key.length > 0 && !/^https?:\/\//i.test(key),
          ),
        ),
      ];
      await this.prisma.$transaction(async (tx) => {
        await tx.auditLog.deleteMany({
          where: { entity: 'AttendanceApprovalRequest', entityId: id },
        });
        await tx.attendanceExceptionRequest.delete({ where: { id } });
      });
      await Promise.all(photoKeys.map((key) => this.storage.remove(key)));
      await this.audit.record({
        action: 'DELETE',
        entity: 'AttendanceExceptionRequest',
        entityId: id,
        before: { status: existingException.status, manual: existingException.isManualAttendance },
        after: { removed: true },
        ctx,
      });
      await this.safeMarkPayslipNeedsRecalc(
        [existingException.employeeId],
        existingException.workDate,
        'attendance:remove-approval-request',
      );
      return { success: true, removedExceptionRequest: true as const };
    }

    const before = await this.prisma.attendance.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        employeeId: true,
        workDate: true,
        approvalRequestNote: true,
        approvalStatus: true,
        approvalUpdate: true,
        approvalEvidencePhotoUrls: true,
        manualWorkScheduleId: true,
        latePenaltyWaived: true,
        deviceInfo: true,
        checkInPhotoUrl: true,
        checkOutPhotoUrl: true,
        sessions: {
          select: { checkInPhotoUrl: true, checkOutPhotoUrl: true },
        },
      },
    });
    await this.assertWorkDateIsEditable(before.workDate);
    await this.assertPayslipEditableForDate(before.workDate, [before.employeeId]);

    if (!before.approvalRequestNote && before.approvalStatus === 'APPROVED')
      throw new BadRequestException('Bản ghi này không có phiếu xin duyệt để xóa');

    const beforeUpdate =
      before.approvalUpdate &&
      typeof before.approvalUpdate === 'object' &&
      !Array.isArray(before.approvalUpdate)
        ? (before.approvalUpdate as unknown as AttendanceApprovalUpdate)
        : {};
    const preservedCorrectionItems = (beforeUpdate.items ?? []).filter((item) =>
      Boolean(item.fromCorrectionId || item.source === 'CORRECTION'),
    );

    // Hard Invariant 1: Never delete Attendance punches/sessions; clear only legacy approval metadata.
    const record = await this.prisma.$transaction(async (tx) => {
      await tx.auditLog.deleteMany({
        where: { entity: 'AttendanceApprovalRequest', entityId: id },
      });
      return tx.attendance.update({
        where: { id },
        data: {
          approvalStatus: 'APPROVED',
          exceptionType: null,
          approvalRequestNote: null,
          approvalUpdate: preservedCorrectionItems.length
            ? ({
                items: preservedCorrectionItems,
              } as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          approvalEvidencePhotoUrls: [],
          approvalReviewedAt: null,
          approvalReviewedById: null,
          approvalReviewNote: null,
        },
      });
    });
    await Promise.all(
      before.approvalEvidencePhotoUrls
        .filter((key) => !/^https?:\/\//i.test(key))
        .map((key) => this.storage.remove(key)),
    );
    await this.audit.record({
      action: 'DELETE',
      entity: 'Attendance',
      entityId: id,
      before: { approvalStatus: before.approvalStatus },
      after: { removed: true },
      ctx,
    });
    await this.safeMarkPayslipNeedsRecalc(
      [before.employeeId],
      before.workDate,
      'attendance:remove-approval-request',
    );
    return this.withoutAuditPhotoKeys(record);
  }

  /** Immutable audit trail for the request, including employee revisions and manager decisions. */
  async approvalHistory(id: string) {
    const exceptionExists =
      typeof this.prisma.attendanceExceptionRequest?.findUnique === 'function'
        ? await this.prisma.attendanceExceptionRequest.findUnique({
            where: { id },
            select: { id: true },
          })
        : null;
    if (!exceptionExists) {
      await this.prisma.attendance.findUniqueOrThrow({
        where: { id },
        select: { id: true },
      });
    }
    return this.prisma.auditLog
      .findMany({
        where: { entity: 'AttendanceApprovalRequest', entityId: id },
        select: {
          id: true,
          action: true,
          after: true,
          createdAt: true,
          actor: { select: { fullName: true, email: true } },
        },
        orderBy: { createdAt: 'asc' },
      })
      .then((entries) =>
        entries.map((entry) => {
          const after =
            entry.after && typeof entry.after === 'object' && !Array.isArray(entry.after)
              ? (entry.after as Record<string, unknown>)
              : {};
          const operation = typeof after.operation === 'string' ? after.operation : undefined;
          const status =
            typeof after.approvalStatus === 'string' ? after.approvalStatus : undefined;
          const detailAction =
            operation ??
            (entry.action === 'CREATE'
              ? 'CREATE'
              : entry.action === 'APPROVE'
                ? 'APPROVE'
                : entry.action === 'REJECT'
                  ? 'REJECT'
                  : entry.action === 'DELETE'
                    ? 'DELETE'
                    : after.action === 'CANCEL_APPROVAL'
                      ? 'CANCEL_APPROVAL'
                      : status === 'NEEDS_MORE_INFO'
                        ? 'NEEDS_MORE_INFO'
                        : status === 'APPROVED'
                          ? 'APPROVE'
                          : status === 'REJECTED'
                            ? 'REJECT'
                            : 'UPDATE');
          const meta = parseHistoryChangeMeta(after);
          const editNote =
            meta.editNote ??
            (typeof after.note === 'string' && after.note.trim() ? after.note.trim() : null);
          return {
            ...entry,
            detailAction,
            ...(meta.editedByManager ? { editedByManager: true } : {}),
            ...(editNote !== null ? { editNote } : {}),
            ...(meta.changes.length ? { changes: meta.changes } : {}),
          };
        }),
      );
  }

  async updateSession(
    attendanceId: string,
    sessionId: string,
    dto: UpdateAttendanceSessionDto,
    ctx: AuditContext,
  ) {
    const before = await this.prisma.attendanceSession.findFirst({
      where: { id: sessionId, attendanceId },
      include: {
        attendance: { select: { employeeId: true, workDate: true } },
      },
    });
    if (!before) throw new NotFoundException('Không tìm thấy phiên chấm công');
    await this.assertWorkDateIsEditable(before.attendance.workDate);
    await this.assertPayslipEditableForDate(before.attendance.workDate, [
      before.attendance.employeeId,
    ]);
    const locationIds = [dto.checkInLocationId, dto.checkOutLocationId].filter((id): id is string =>
      Boolean(id),
    );
    if (locationIds.length) {
      const locations = await this.prisma.branchLocation.findMany({
        where: {
          id: { in: locationIds },
          isActive: true,
          branch: { isActive: true },
        },
        select: { id: true },
      });
      if (locations.length !== new Set(locationIds).size)
        throw new BadRequestException('Chi nhánh hoặc điểm chấm công không hợp lệ');
    }
    const checkInAt = dto.checkInAt ? new Date(dto.checkInAt) : before.checkInAt;
    const isClearingCheckOut = dto.checkOutAt === null;
    const checkOutAt =
      dto.checkOutAt === undefined
        ? before.checkOutAt
        : dto.checkOutAt
          ? new Date(dto.checkOutAt)
          : null;
    if (checkOutAt && checkOutAt < checkInAt)
      throw new BadRequestException('Giờ chấm ra phải sau giờ chấm vào');
    const session = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.attendanceSession.update({
        where: { id: sessionId },
        data: {
          checkInAt,
          checkOutAt,
          ...(isClearingCheckOut
            ? {
                checkOutLat: null,
                checkOutLng: null,
                checkOutAccuracyMeters: null,
                checkOutDistanceMeters: null,
              }
            : {}),
          source: 'ADMIN_EDIT',
          editedById: ctx.actorId ?? null,
          editedAt: new Date(),
          ...(dto.checkInLocationId !== undefined
            ? { checkInLocationId: dto.checkInLocationId || null }
            : {}),
          ...(dto.checkOutLocationId !== undefined
            ? { checkOutLocationId: dto.checkOutLocationId || null }
            : {}),
        },
      });
      await this.synchronizeAttendanceFromSessions(tx, attendanceId);
      return updated;
    });
    await this.audit.record({
      action: 'UPDATE',
      entity: 'AttendanceSession',
      entityId: sessionId,
      before: {
        checkInAt: before.checkInAt,
        checkOutAt: before.checkOutAt,
        checkInLocationId: before.checkInLocationId,
        checkOutLocationId: before.checkOutLocationId,
      },
      after: {
        checkInAt: session.checkInAt,
        checkOutAt: session.checkOutAt,
        checkInLocationId: session.checkInLocationId,
        checkOutLocationId: session.checkOutLocationId,
      },
      ctx,
    });
    await this.safeMarkPayslipNeedsRecalc(
      [before.attendance.employeeId],
      before.attendance.workDate,
      'attendance:update-session',
    );
    return session;
  }

  async createSession(attendanceId: string, dto: CreateAttendanceSessionDto, ctx: AuditContext) {
    const attendance = await this.prisma.attendance.findUniqueOrThrow({
      where: { id: attendanceId },
      include: { sessions: { orderBy: { sequence: 'asc' } } },
    });
    await this.assertWorkDateIsEditable(attendance.workDate);
    await this.assertPayslipEditableForDate(attendance.workDate, [attendance.employeeId]);
    if (attendance.sessions.length >= 2)
      throw new BadRequestException('Mỗi ngày chỉ hỗ trợ tối đa 2 ca chấm công');
    const checkInAt = new Date(dto.checkInAt);
    const checkOutAt = dto.checkOutAt ? new Date(dto.checkOutAt) : null;
    if (checkOutAt && checkOutAt < checkInAt)
      throw new BadRequestException('Giờ ra phải sau giờ vào');
    const locationIds = [dto.checkInLocationId, dto.checkOutLocationId].filter((id): id is string =>
      Boolean(id),
    );
    if (locationIds.length) {
      const locations = await this.prisma.branchLocation.findMany({
        where: {
          id: { in: locationIds },
          isActive: true,
          branch: { isActive: true },
        },
        select: { id: true },
      });
      if (locations.length !== new Set(locationIds).size)
        throw new BadRequestException('Chi nhánh hoặc điểm chấm công không hợp lệ');
    }
    const session = await this.prisma.$transaction(async (tx) => {
      const created = await tx.attendanceSession.create({
        data: {
          attendanceId,
          sequence: attendance.sessions.length + 1,
          checkInAt,
          checkOutAt,
          checkInLocationId: dto.checkInLocationId || null,
          checkOutLocationId: dto.checkOutLocationId || null,
          source: 'ADMIN_EDIT',
          editedById: ctx.actorId ?? null,
          editedAt: new Date(),
        },
      });
      await this.synchronizeAttendanceFromSessions(tx, attendanceId);
      return created;
    });
    await this.audit.record({
      action: 'CREATE',
      entity: 'AttendanceSession',
      entityId: session.id,
      after: { attendanceId, sequence: session.sequence },
      ctx,
    });
    await this.safeMarkPayslipNeedsRecalc(
      [attendance.employeeId],
      attendance.workDate,
      'attendance:create-session',
    );
    return session;
  }

  /** Manager-only overrides stored with the attendance record, never changing company policy defaults. */
  async updateAdjustment(id: string, dto: UpdateAttendanceAdjustmentDto, ctx: AuditContext) {
    const before = await this.prisma.attendance.findUniqueOrThrow({
      where: { id },
    });
    await this.assertWorkDateIsEditable(before.workDate);
    await this.assertPayslipEditableForDate(before.workDate, [before.employeeId]);
    let schedule: { id: string; name: string } | null = null;
    if (dto.workScheduleId) {
      schedule = await this.prisma.workSchedule.findUnique({
        where: { id: dto.workScheduleId },
        select: { id: true, name: true },
      });
      if (!schedule) throw new BadRequestException('Ca làm đã chọn không còn tồn tại');
    }
    const previous = (before.approvalUpdate ?? {}) as unknown as AttendanceApprovalUpdate;
    if (
      dto.latePenaltyWaived &&
      !before.latePenaltyWaived &&
      !previous.items?.some((item) => item.type === 'LATE_ARRIVAL' && item.decision === 'APPROVED')
    )
      throw new BadRequestException('Chỉ có thể miễn đi muộn khi đơn xin đi muộn đã được duyệt');
    if (dto.workScheduleId && dto.manualScheduleTimes)
      throw new BadRequestException('Chọn ca làm hoặc ca thủ công');
    if (dto.manualScheduleTimes) {
      const toMinutes = (value: string) => {
        const [hours, minutes] = value.split(':').map(Number);
        return hours * 60 + minutes;
      };
      const { startTime, endTime, secondStartTime, secondEndTime } = dto.manualScheduleTimes;
      const hasSecondStart = Boolean(secondStartTime);
      const hasSecondEnd = Boolean(secondEndTime);
      if (
        toMinutes(endTime) <= toMinutes(startTime) ||
        hasSecondStart !== hasSecondEnd ||
        (hasSecondStart &&
          hasSecondEnd &&
          (toMinutes(secondEndTime!) <= toMinutes(secondStartTime!) ||
            toMinutes(secondStartTime!) < toMinutes(endTime)))
      )
        throw new BadRequestException('Giờ ca thủ công không hợp lệ');
    }
    const adjustment: AttendanceApprovalUpdate = {
      ...previous,
      ...(dto.latePenalty !== undefined ? { manualLatePenalty: dto.latePenalty } : {}),
      ...(dto.reward !== undefined ? { manualReward: dto.reward } : {}),
      ...(dto.manualScheduleTimes ? { manualScheduleTimes: dto.manualScheduleTimes } : {}),
    };
    if (dto.workScheduleId) delete adjustment.manualScheduleTimes;
    const record = await this.prisma.attendance.update({
      where: { id },
      data: {
        ...(schedule
          ? {
              manualWorkScheduleId: schedule.id,
              manualWorkScheduleName: schedule.name,
            }
          : {}),
        ...(dto.manualScheduleTimes
          ? { manualWorkScheduleId: null, manualWorkScheduleName: 'Thủ công' }
          : {}),
        ...(dto.latePenaltyWaived !== undefined
          ? { latePenaltyWaived: dto.latePenaltyWaived }
          : {}),
        approvalUpdate: adjustment as Prisma.InputJsonValue,
      },
    });
    await this.audit.record({
      action: 'UPDATE',
      entity: 'Attendance',
      entityId: id,
      before: {
        manualWorkScheduleId: before.manualWorkScheduleId,
        approvalUpdate: previous,
      },
      after: {
        manualWorkScheduleId: record.manualWorkScheduleId,
        approvalUpdate: adjustment,
      },
      ctx,
    });
    await this.safeMarkPayslipNeedsRecalc(
      [before.employeeId],
      before.workDate,
      'attendance:update-adjustment',
    );
    return this.withoutAuditPhotoKeys(record);
  }

  private normalizeManualScheduleTimes(input: {
    startTime: string;
    endTime: string;
    secondStartTime?: string | null;
    secondEndTime?: string | null;
  }): {
    startTime: string;
    endTime: string;
    secondStartTime?: string;
    secondEndTime?: string;
  } {
    const isHhMm = (val?: string | null): val is string =>
      Boolean(val && /^([01]\d|2[0-3]):[0-5]\d$/.test(val.trim()));
    if (!isHhMm(input.startTime) || !isHhMm(input.endTime)) {
      throw new BadRequestException('Giờ bắt đầu và kết thúc ca không hợp lệ');
    }
    const toMinutes = (val: string) => {
      const [h, m] = val.trim().split(':').map(Number);
      return h * 60 + m;
    };
    const startTime = input.startTime.trim();
    const endTime = input.endTime.trim();
    if (toMinutes(endTime) <= toMinutes(startTime)) {
      throw new BadRequestException('Giờ cuối ca phải sau giờ đầu ca');
    }
    const rawSecondStart = input.secondStartTime?.trim() || '';
    const rawSecondEnd = input.secondEndTime?.trim() || '';
    const hasSecondStart = rawSecondStart.length > 0;
    const hasSecondEnd = rawSecondEnd.length > 0;
    if (hasSecondStart !== hasSecondEnd) {
      throw new BadRequestException('Cần nhập đủ giờ đầu ca 2 và cuối ca 2');
    }
    if (hasSecondStart && hasSecondEnd) {
      if (!isHhMm(rawSecondStart) || !isHhMm(rawSecondEnd)) {
        throw new BadRequestException('Giờ ca 2 không hợp lệ');
      }
      if (toMinutes(rawSecondEnd) <= toMinutes(rawSecondStart)) {
        throw new BadRequestException('Giờ cuối ca 2 phải sau giờ đầu ca 2');
      }
      if (toMinutes(rawSecondStart) < toMinutes(endTime)) {
        throw new BadRequestException('Giờ đầu ca 2 không được trước giờ cuối ca 1');
      }
      return {
        startTime,
        endTime,
        secondStartTime: rawSecondStart,
        secondEndTime: rawSecondEnd,
      };
    }
    return { startTime, endTime };
  }

  async removeSession(attendanceId: string, sessionId: string, ctx: AuditContext) {
    const before = await this.prisma.attendanceSession.findFirst({
      where: { id: sessionId, attendanceId },
      include: {
        attendance: { select: { employeeId: true, workDate: true } },
      },
    });
    if (!before) throw new NotFoundException('Không tìm thấy phiên chấm công');
    await this.assertWorkDateIsEditable(before.attendance.workDate);
    await this.assertPayslipEditableForDate(before.attendance.workDate, [
      before.attendance.employeeId,
    ]);
    await this.prisma.$transaction(async (tx) => {
      await tx.attendanceSession.delete({ where: { id: sessionId } });
      await this.synchronizeAttendanceFromSessions(tx, attendanceId);
    });
    await Promise.all(
      [before.checkInPhotoUrl, before.checkOutPhotoUrl]
        .filter((key): key is string => Boolean(key))
        .map((key) => this.storage.remove(key)),
    );
    await this.audit.record({
      action: 'DELETE',
      entity: 'AttendanceSession',
      entityId: sessionId,
      before: { attendanceId, sequence: before.sequence },
      ctx,
    });
    await this.safeMarkPayslipNeedsRecalc(
      [before.attendance.employeeId],
      before.attendance.workDate,
      'attendance:remove-session',
    );
    return { success: true };
  }

  private async resolveCorrectionBranchAndLocation(
    branchId: string | null | undefined,
    branchLocationId: string | null | undefined,
    label: string,
  ): Promise<{ branchId: string | null; branchLocationId: string | null }> {
    if (!branchId && !branchLocationId) {
      return { branchId: null, branchLocationId: null };
    }
    if (branchLocationId) {
      const location = await this.prisma.branchLocation.findFirst({
        where: {
          id: branchLocationId,
          isActive: true,
          branch: { isActive: true },
        },
        select: { id: true, branchId: true },
      });
      if (!location)
        throw new BadRequestException(
          `Điểm chấm công (${label}) không tồn tại hoặc đã ngừng hoạt động`,
        );
      if (branchId && location.branchId !== branchId)
        throw new BadRequestException(`Điểm chấm công (${label}) không thuộc chi nhánh đã chọn`);
      return { branchId: location.branchId, branchLocationId: location.id };
    }
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId!, isActive: true },
      select: {
        id: true,
        locations: {
          where: { isActive: true },
          select: { id: true },
          orderBy: { createdAt: 'asc' },
          take: 1,
        },
      },
    });
    if (!branch)
      throw new BadRequestException(`Chi nhánh (${label}) không tồn tại hoặc đã ngừng hoạt động`);
    return {
      branchId: branch.id,
      branchLocationId: branch.locations[0]?.id ?? null,
    };
  }

  private async validateCorrectionPayload(params: {
    employeeId: string;
    workDate: Date;
    requestType: AttendanceCorrectionTypeDtoValue;
    workScheduleId: string | null;
    branchId: string | null;
    branchLocationId: string | null;
    secondBranchId: string | null;
    secondBranchLocationId: string | null;
    proposedCheckIn: Date | null;
    proposedCheckOut: Date | null;
    proposedCheckIn2: Date | null;
    proposedCheckOut2: Date | null;
    overtimeMinutes: number | null;
    existingAttendanceId?: string | null;
  }) {
    const {
      requestType,
      proposedCheckIn,
      proposedCheckOut,
      proposedCheckIn2,
      proposedCheckOut2,
      overtimeMinutes,
    } = params;

    if (proposedCheckIn && proposedCheckOut && proposedCheckOut < proposedCheckIn)
      throw new BadRequestException('Giờ ra ca 1 phải sau giờ vào ca 1');

    if (proposedCheckIn2 && proposedCheckOut2 && proposedCheckOut2 < proposedCheckIn2)
      throw new BadRequestException('Giờ ra ca 2 phải sau giờ vào ca 2');

    if (proposedCheckOut2 && !proposedCheckIn2) {
      const existingSession2 = params.existingAttendanceId
        ? await this.prisma.attendanceSession.findUnique({
            where: {
              attendanceId_sequence: {
                attendanceId: params.existingAttendanceId,
                sequence: 2,
              },
            },
            select: { id: true },
          })
        : null;
      if (!existingSession2)
        throw new BadRequestException('Cần bổ sung giờ vào ca 2 trước khi thêm giờ ra ca 2');
    }

    const hasAnyPunchTime = Boolean(
      proposedCheckIn || proposedCheckOut || proposedCheckIn2 || proposedCheckOut2,
    );

    if (requestType === 'MISSED_PUNCH') {
      if (!hasAnyPunchTime) {
        throw new BadRequestException('Cần bổ sung ít nhất một mốc giờ vào hoặc giờ ra');
      }
      const existingAtt =
        params.existingAttendanceId && typeof this.prisma.attendance?.findUnique === 'function'
          ? await this.prisma.attendance.findUnique({
              where: { id: params.existingAttendanceId },
              include: {
                sessions: { orderBy: { sequence: 'asc' } },
              },
            })
          : null;
      const existingSessions = Array.isArray(
        (
          existingAtt as {
            sessions?: Array<{ sequence: number; checkInAt: Date | null; checkOutAt: Date | null }>;
          } | null
        )?.sessions,
      )
        ? (
            existingAtt as {
              sessions: Array<{
                sequence: number;
                checkInAt: Date | null;
                checkOutAt: Date | null;
              }>;
            }
          ).sessions
        : [];
      const s1 = existingSessions.find((s) => s.sequence === 1) ?? existingSessions[0];
      const s2 =
        existingSessions.find((s) => s.sequence === 2) ??
        (existingSessions.length >= 2 ? existingSessions[1] : undefined);
      const effIn1 = proposedCheckIn ?? s1?.checkInAt ?? existingAtt?.checkInAt ?? null;
      const effOut1 =
        proposedCheckOut ?? s1?.checkOutAt ?? (!s2 ? (existingAtt?.checkOutAt ?? null) : null);
      if (!effIn1 || !effOut1) {
        throw new BadRequestException('Ngày chấm thiếu bắt buộc nhập đủ giờ vào và giờ ra');
      }
      if (effOut1 <= effIn1) {
        throw new BadRequestException('Giờ ra ca 1 phải sau giờ vào ca 1');
      }
      if (proposedCheckIn2 || proposedCheckOut2 || s2) {
        const effIn2 = proposedCheckIn2 ?? s2?.checkInAt ?? null;
        const effOut2 = proposedCheckOut2 ?? s2?.checkOutAt ?? null;
        if (!effIn2 || !effOut2) {
          throw new BadRequestException('Ca 2 chấm thiếu bắt buộc nhập đủ giờ vào 2 và giờ ra 2');
        }
        if (effOut2 <= effIn2) {
          throw new BadRequestException('Giờ ra ca 2 phải sau giờ vào ca 2');
        }
      }
    }

    if (requestType === 'LATE_ARRIVAL' && !proposedCheckIn && !proposedCheckIn2)
      throw new BadRequestException('Cần nhập giờ dự kiến đến cho đơn xin đi muộn');

    if (requestType === 'EARLY_LEAVE' && !proposedCheckOut && !proposedCheckOut2)
      throw new BadRequestException('Cần nhập giờ dự kiến về cho đơn xin về sớm');

    if (requestType === 'OVERTIME' && !hasAnyPunchTime && (!overtimeMinutes || overtimeMinutes < 1))
      throw new BadRequestException(
        'Cần nhập số phút làm thêm hoặc mốc giờ đề xuất cho đơn xin làm thêm',
      );

    if (
      requestType === 'SCHEDULE_CHANGE' &&
      !params.workScheduleId &&
      !params.branchId &&
      !params.branchLocationId &&
      !params.secondBranchId &&
      !params.secondBranchLocationId &&
      !hasAnyPunchTime
    )
      throw new BadRequestException('Cần chọn ca làm, chi nhánh hoặc khung giờ đề xuất');

    if (params.workScheduleId) {
      const schedule = await this.prisma.workSchedule.findUnique({
        where: { id: params.workScheduleId },
        select: { id: true },
      });
      if (!schedule) throw new NotFoundException('Không tìm thấy ca làm việc đã chọn');
    }

    const primaryBranch = await this.resolveCorrectionBranchAndLocation(
      params.branchId,
      params.branchLocationId,
      'ca 1',
    );
    const secondaryBranch = await this.resolveCorrectionBranchAndLocation(
      params.secondBranchId,
      params.secondBranchLocationId,
      'ca 2',
    );

    return {
      branchId: primaryBranch.branchId,
      branchLocationId: primaryBranch.branchLocationId,
      secondBranchId: secondaryBranch.branchId,
      secondBranchLocationId: secondaryBranch.branchLocationId,
    };
  }

  private async resolveActorNames(
    actorIds: Array<string | null | undefined>,
  ): Promise<Map<string, string>> {
    const uniqueIds = [...new Set(actorIds.filter((id): id is string => Boolean(id && id.trim())))];
    const map = new Map<string, string>();
    if (!uniqueIds.length || typeof this.prisma.user?.findMany !== 'function') {
      return map;
    }
    const users = await this.prisma.user.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, fullName: true },
    });
    for (const user of users) {
      if (user.fullName) map.set(user.id, user.fullName);
    }
    return map;
  }

  private async hydrateCorrectionRequest<T extends CorrectionRequestRaw>(
    request: T,
    includeEvidence = true,
    actorNameById?: Map<string, string>,
  ) {
    const { evidencePhotoUrl, evidencePhotoUrls, ...safe } = request;
    const rawKeys =
      Array.isArray(evidencePhotoUrls) && evidencePhotoUrls.length > 0
        ? evidencePhotoUrls
        : evidencePhotoUrl
          ? [evidencePhotoUrl]
          : [];
    const presigned =
      includeEvidence && rawKeys.length && typeof this.storage?.presignedDownload === 'function'
        ? await Promise.all(rawKeys.map((key) => this.storage.presignedDownload(key)))
        : [];
    const resolvedActors =
      actorNameById ??
      (await this.resolveActorNames((safe.history ?? []).map((entry) => entry.actorId)));
    const history = (safe.history ?? []).map((entry) => {
      const meta = parseHistoryChangeMeta(entry.snapshot);
      const snapObj =
        entry.snapshot && typeof entry.snapshot === 'object' && !Array.isArray(entry.snapshot)
          ? (entry.snapshot as Record<string, unknown>)
          : null;
      const effectiveAction =
        snapObj?.operation === 'CANCEL_APPROVAL' ? 'CANCEL_APPROVAL' : entry.action;
      return {
        ...entry,
        action: effectiveAction,
        actorName:
          entry.actorName ?? (entry.actorId ? (resolvedActors.get(entry.actorId) ?? null) : null),
        ...(meta.editedByManager ? { editedByManager: true } : {}),
        ...(meta.editNote !== null ? { editNote: meta.editNote } : {}),
        ...(meta.changes.length ? { changes: meta.changes } : {}),
      };
    });
    return {
      ...safe,
      history,
      requestType: (safe.requestType ?? 'MISSED_PUNCH') as AttendanceCorrectionTypeDtoValue,
      workScheduleId: safe.workScheduleId ?? null,
      branchId: safe.branchId ?? null,
      branchLocationId: safe.branchLocationId ?? null,
      secondBranchId: safe.secondBranchId ?? null,
      secondBranchLocationId: safe.secondBranchLocationId ?? null,
      proposedCheckIn2: safe.proposedCheckIn2 ?? null,
      proposedCheckOut2: safe.proposedCheckOut2 ?? null,
      overtimeMinutes: safe.overtimeMinutes ?? null,
      overtimeApprovedMinutes: safe.overtimeApprovedMinutes ?? null,
      evidencePhoto: presigned[0] ?? null,
      evidencePhotos: presigned,
      hasEvidencePhoto: rawKeys.length > 0,
    };
  }

  private async hydrateCorrectionRequests<T extends CorrectionRequestRaw>(
    requests: T[],
    includeEvidence = true,
  ) {
    const actorIds = requests.flatMap((request) =>
      (request.history ?? []).map((entry) => entry.actorId),
    );
    const actorNameById = await this.resolveActorNames(actorIds);
    return Promise.all(
      requests.map((request) =>
        this.hydrateCorrectionRequest(request, includeEvidence, actorNameById),
      ),
    );
  }

  async getEmployeePrimaryBranchId(employeeId: string): Promise<string | null> {
    if (typeof this.prisma.employee?.findUnique !== 'function') return null;
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { primaryBranchId: true },
    });
    return employee?.primaryBranchId ?? null;
  }

  async getCorrectionRequestById(
    id: string,
    scope: { scopeEmployeeId?: string | null; branchIds?: string[] },
  ) {
    const request = await this.prisma.attendanceCorrectionRequest.findUnique({
      where: { id },
      include: CORRECTION_REQUEST_INCLUDE,
    });
    if (!request) {
      throw new NotFoundException('Không tìm thấy đơn xin duyệt công');
    }
    if (scope.scopeEmployeeId && request.employeeId !== scope.scopeEmployeeId) {
      throw new ForbiddenException('Không có quyền xem đơn xin duyệt công của nhân viên khác');
    }
    if (scope.branchIds) {
      const matchesTargetBranch = Boolean(
        (request.branchId && scope.branchIds.includes(request.branchId)) ||
          (request.secondBranchId && scope.branchIds.includes(request.secondBranchId)),
      );
      if (!matchesTargetBranch) {
        await this.assertEmployeeInBranches(request.employeeId, scope.branchIds);
      }
    }
    return this.hydrateCorrectionRequest(request as CorrectionRequestRaw, true).then(
      async (hydrated) => {
        const resolved = await this.getEffectiveResolver().resolveSingle(
          request.employeeId,
          request.workDate,
        );
        return {
          ...hydrated,
          actual: resolved.actual,
          effective: resolved.effective,
          appliedSources: resolved.appliedSources,
        };
      },
    );
  }

  async withdrawOrRemoveAttendanceApproval(
    id: string,
    options: { employeeId?: string | null; canDeleteAny: boolean },
    ctx: AuditContext,
  ) {
    const existingException =
      typeof this.prisma.attendanceExceptionRequest?.findUnique === 'function'
        ? await this.prisma.attendanceExceptionRequest.findUnique({
            where: { id },
            select: {
              id: true,
              employeeId: true,
              status: true,
            },
          })
        : null;
    if (existingException) {
      if (!options.canDeleteAny) {
        if (!options.employeeId || existingException.employeeId !== options.employeeId) {
          throw new ForbiddenException('Bạn chỉ có thể rút đơn của chính mình');
        }
        if (!['PENDING', 'NEEDS_MORE_INFO'].includes(existingException.status)) {
          throw new ConflictException(
            'Chỉ có thể rút hoặc xóa đơn đang chờ duyệt hoặc cần bổ sung',
          );
        }
      }
      await this.removeApprovalRequest(id, ctx);
      return { success: true, id };
    }

    const before = await this.prisma.attendance.findUnique({
      where: { id },
      select: {
        id: true,
        employeeId: true,
        approvalStatus: true,
        approvalRequestNote: true,
        exceptionType: true,
      },
    });
    if (!before) {
      throw new NotFoundException('Không tìm thấy phiếu chấm công');
    }
    if (!options.canDeleteAny) {
      if (!options.employeeId || before.employeeId !== options.employeeId) {
        throw new ForbiddenException('Bạn chỉ có thể rút đơn của chính mình');
      }
      if (before.approvalStatus !== 'PENDING') {
        throw new ConflictException('Chỉ có thể rút hoặc xóa đơn đang chờ duyệt hoặc cần bổ sung');
      }
    }
    await this.removeApprovalRequest(id, ctx);
    return { success: true, id };
  }

  private correctionBranchScopeWhere(
    branchIds: string[],
  ): Prisma.AttendanceCorrectionRequestWhereInput {
    if (!branchIds.length) return { id: '__no_assigned_branch__' };
    return {
      OR: [
        { employee: this.branchEmployeeWhere(branchIds) },
        { branchId: { in: branchIds } },
        { secondBranchId: { in: branchIds } },
      ],
    };
  }

  async createCorrectionRequest(
    employeeId: string,
    dto: CreateAttendanceCorrectionDto,
    ctx: AuditContext,
    options?: { bypassRetroactiveLimit?: boolean; requireEvidencePhoto?: boolean; now?: Date },
  ) {
    const requestType: AttendanceCorrectionTypeDtoValue = dto.requestType ?? 'MISSED_PUNCH';
    let attendance: { id: string; workDate: Date } | null = null;
    if (dto.attendanceId) {
      attendance = await this.prisma.attendance.findFirst({
        where: { id: dto.attendanceId, employeeId },
        select: { id: true, workDate: true },
      });
      if (!attendance) throw new NotFoundException('Không tìm thấy bản ghi chấm công');
    }
    if (!dto.workDate && !attendance) throw new BadRequestException('Cần chọn ngày chấm công');
    const workDate = dto.workDate ? workDateFromIsoDate(dto.workDate) : attendance!.workDate;

    const proposedCheckInRaw = dto.proposedCheckIn ?? dto.lateArrivalTime;
    const proposedCheckIn = proposedCheckInRaw ? new Date(proposedCheckInRaw) : null;
    const proposedCheckOut = dto.proposedCheckOut ? new Date(dto.proposedCheckOut) : null;
    const proposedCheckIn2 = dto.proposedCheckIn2 ? new Date(dto.proposedCheckIn2) : null;
    const proposedCheckOut2 = dto.proposedCheckOut2 ? new Date(dto.proposedCheckOut2) : null;

    await this.assertWorkDateIsEditable(workDate);
    await this.assertRetroactiveApprovalWindow(workDate, {
      bypassLimit: options?.bypassRetroactiveLimit,
      now: options?.now,
    });
    await this.assertPayslipEditableForDate(workDate, [employeeId]);

    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      select: { id: true, fullName: true },
    });
    if (!employee) throw new NotFoundException('Không tìm thấy nhân viên');

    if (!attendance) {
      attendance = await this.prisma.attendance.findUnique({
        where: { employeeId_workDate: { employeeId, workDate } },
        select: { id: true, workDate: true },
      });
    }

    const resolvedBranches = await this.validateCorrectionPayload({
      employeeId,
      workDate,
      requestType,
      workScheduleId: dto.workScheduleId ?? null,
      branchId: dto.branchId ?? null,
      branchLocationId: dto.branchLocationId ?? null,
      secondBranchId: dto.secondBranchId ?? null,
      secondBranchLocationId: dto.secondBranchLocationId ?? null,
      proposedCheckIn,
      proposedCheckOut,
      proposedCheckIn2,
      proposedCheckOut2,
      overtimeMinutes: dto.overtimeMinutes ?? null,
      existingAttendanceId: attendance?.id ?? null,
    });

    const duplicate = await this.prisma.attendanceCorrectionRequest.findFirst({
      where: {
        employeeId,
        workDate,
        requestType,
        status: { in: ['PENDING', 'NEEDS_MORE_INFO'] },
      },
    });
    if (duplicate) throw new BadRequestException('Đã có đơn cùng loại đang chờ duyệt cho ngày này');

    const incomingPhotos: string[] = [];
    if (dto.evidencePhoto?.trim()) incomingPhotos.push(dto.evidencePhoto.trim());
    if (dto.evidencePhotos?.length) {
      for (const rawPhoto of dto.evidencePhotos) {
        const photo = rawPhoto.trim();
        if (photo && !incomingPhotos.includes(photo)) incomingPhotos.push(photo);
      }
    }
    if (incomingPhotos.length > 5)
      throw new BadRequestException('Mỗi đơn chỉ hỗ trợ tối đa 5 ảnh minh chứng');
    if (incomingPhotos.some((photo) => !isValidEvidenceImageValue(photo)))
      throw new BadRequestException('Ảnh minh chứng không hợp lệ (cần ảnh base64 hoặc URL hợp lệ)');
    const requireEvidencePhoto = options?.requireEvidencePhoto ?? true;
    if (requireEvidencePhoto && incomingPhotos.length < 1)
      throw new BadRequestException('Bắt buộc đính kèm ít nhất 1 ảnh minh chứng');

    const uploadedKeys = await Promise.all(
      incomingPhotos.map((photo) =>
        this.storeEvidencePhoto(`attendance/${employeeId}/correction`, photo),
      ),
    );
    const evidencePhotoUrl = uploadedKeys[0] ?? null;

    const request = await this.prisma.attendanceCorrectionRequest.create({
      data: {
        employeeId,
        attendanceId: attendance?.id ?? null,
        requestType,
        workDate,
        workScheduleId: dto.workScheduleId ?? null,
        branchId: resolvedBranches.branchId,
        branchLocationId: resolvedBranches.branchLocationId,
        secondBranchId: resolvedBranches.secondBranchId,
        secondBranchLocationId: resolvedBranches.secondBranchLocationId,
        proposedCheckIn,
        proposedCheckOut,
        proposedCheckIn2,
        proposedCheckOut2,
        overtimeMinutes: dto.overtimeMinutes ?? null,
        reason: dto.reason,
        evidencePhotoUrl,
        evidencePhotoUrls: uploadedKeys,
      },
      include: CORRECTION_REQUEST_INCLUDE,
    });

    await this.prisma.attendanceCorrectionHistory.create({
      data: {
        requestId: request.id,
        action: 'CREATED',
        actorId: ctx.actorId,
        note: dto.reason,
        snapshot: {
          requestType,
          workScheduleId: request.workScheduleId ?? null,
          branchId: request.branchId ?? null,
          secondBranchId: request.secondBranchId ?? null,
          proposedCheckIn: request.proposedCheckIn?.toISOString() ?? null,
          proposedCheckOut: request.proposedCheckOut?.toISOString() ?? null,
          proposedCheckIn2: request.proposedCheckIn2?.toISOString() ?? null,
          proposedCheckOut2: request.proposedCheckOut2?.toISOString() ?? null,
          overtimeMinutes: request.overtimeMinutes ?? null,
          evidenceCount: uploadedKeys.length,
          evidenceAttached: uploadedKeys.length > 0,
        },
      },
    });
    await this.audit.record({
      action: 'CREATE',
      entity: 'AttendanceCorrectionRequest',
      entityId: request.id,
      after: {
        employeeId,
        requestType,
        workDate: workDate.toISOString().slice(0, 10),
        workScheduleId: request.workScheduleId ?? null,
        branchId: request.branchId ?? null,
        secondBranchId: request.secondBranchId ?? null,
        hasCheckIn: Boolean(proposedCheckIn),
        hasCheckOut: Boolean(proposedCheckOut),
        hasCheckIn2: Boolean(proposedCheckIn2),
        hasCheckOut2: Boolean(proposedCheckOut2),
        overtimeMinutes: request.overtimeMinutes ?? null,
        evidenceCount: uploadedKeys.length,
      },
      ctx,
    });
    if (typeof this.notifications?.notifyPermission === 'function') {
      await this.notifications.notifyPermission(
        'attendance:review',
        {
          type: 'ATTENDANCE_CORRECTION_SUBMITTED',
          title: 'Có đơn xin duyệt công mới',
          body: `${employee.fullName ?? 'Nhân viên'} gửi đơn xin duyệt công ngày ${workDate.toISOString().slice(0, 10)}`,
          data: {
            correctionId: request.id,
            employeeId,
            requestType,
            actionUrl: `/dashboard/phe-duyet?correctionId=${request.id}`,
          },
        },
        ctx.actorId,
      );
    }
    return this.hydrateCorrectionRequest(request as CorrectionRequestRaw);
  }

  async updateCorrectionRequest(
    id: string,
    employeeId: string,
    dto: UpdateAttendanceCorrectionDto,
    ctx: AuditContext,
  ) {
    const before = await this.prisma.attendanceCorrectionRequest.findFirst({
      where: { id, employeeId },
    });
    if (!before) throw new NotFoundException('Không tìm thấy đơn xin duyệt công');
    if (!['PENDING', 'NEEDS_MORE_INFO'].includes(before.status))
      throw new BadRequestException('Chỉ có thể cập nhật đơn đang chờ duyệt hoặc cần bổ sung');
    await this.assertWorkDateIsEditable(before.workDate);
    await this.assertPayslipEditableForDate(before.workDate, [employeeId]);

    const nextRequestType: AttendanceCorrectionTypeDtoValue =
      dto.requestType ?? before.requestType ?? 'MISSED_PUNCH';

    const nextWorkScheduleId =
      dto.workScheduleId !== undefined ? dto.workScheduleId : (before.workScheduleId ?? null);

    const nextBranchIdInput = dto.branchId !== undefined ? dto.branchId : (before.branchId ?? null);
    const nextBranchLocationIdInput =
      dto.branchLocationId !== undefined
        ? dto.branchLocationId
        : dto.branchId !== undefined && dto.branchId !== before.branchId
          ? null
          : (before.branchLocationId ?? null);

    const nextSecondBranchIdInput =
      dto.secondBranchId !== undefined ? dto.secondBranchId : (before.secondBranchId ?? null);
    const nextSecondBranchLocationIdInput =
      dto.secondBranchLocationId !== undefined
        ? dto.secondBranchLocationId
        : dto.secondBranchId !== undefined && dto.secondBranchId !== before.secondBranchId
          ? null
          : (before.secondBranchLocationId ?? null);

    const checkInInput =
      dto.proposedCheckIn !== undefined
        ? dto.proposedCheckIn
        : dto.lateArrivalTime !== undefined
          ? dto.lateArrivalTime
          : undefined;
    const nextProposedCheckIn =
      checkInInput === undefined
        ? before.proposedCheckIn
        : checkInInput
          ? new Date(checkInInput)
          : null;
    const nextProposedCheckOut =
      dto.proposedCheckOut === undefined
        ? before.proposedCheckOut
        : dto.proposedCheckOut
          ? new Date(dto.proposedCheckOut)
          : null;
    const nextProposedCheckIn2 =
      dto.proposedCheckIn2 === undefined
        ? (before.proposedCheckIn2 ?? null)
        : dto.proposedCheckIn2
          ? new Date(dto.proposedCheckIn2)
          : null;
    const nextProposedCheckOut2 =
      dto.proposedCheckOut2 === undefined
        ? (before.proposedCheckOut2 ?? null)
        : dto.proposedCheckOut2
          ? new Date(dto.proposedCheckOut2)
          : null;
    const nextOvertimeMinutes =
      dto.overtimeMinutes === undefined ? (before.overtimeMinutes ?? null) : dto.overtimeMinutes;

    const resolvedBranches = await this.validateCorrectionPayload({
      employeeId,
      workDate: before.workDate,
      requestType: nextRequestType,
      workScheduleId: nextWorkScheduleId,
      branchId: nextBranchIdInput,
      branchLocationId: nextBranchLocationIdInput,
      secondBranchId: nextSecondBranchIdInput,
      secondBranchLocationId: nextSecondBranchLocationIdInput,
      proposedCheckIn: nextProposedCheckIn,
      proposedCheckOut: nextProposedCheckOut,
      proposedCheckIn2: nextProposedCheckIn2,
      proposedCheckOut2: nextProposedCheckOut2,
      overtimeMinutes: nextOvertimeMinutes,
      existingAttendanceId: before.attendanceId ?? null,
    });

    const currentKeys =
      before.evidencePhotoUrls?.length > 0
        ? before.evidencePhotoUrls
        : before.evidencePhotoUrl
          ? [before.evidencePhotoUrl]
          : [];

    const removedKeys: string[] = [];
    let keptKeys = [...currentKeys];

    if (dto.removeEvidencePhotoIndexes?.length) {
      const removeSet = new Set(dto.removeEvidencePhotoIndexes);
      keptKeys = currentKeys.filter((key, index) => {
        if (removeSet.has(index)) {
          removedKeys.push(key);
          return false;
        }
        return true;
      });
    }

    let nextKeys = [...keptKeys];
    if (dto.evidencePhotos?.length) {
      const cleaned = dto.evidencePhotos.map((p) => p.trim()).filter(Boolean);
      if (cleaned.some((p) => !isValidEvidenceImageValue(p))) {
        throw new BadRequestException(
          'Ảnh minh chứng không hợp lệ (cần ảnh base64 hoặc URL hợp lệ)',
        );
      }
      if (keptKeys.length + cleaned.length > 5)
        throw new BadRequestException('Mỗi đơn chỉ hỗ trợ tối đa 5 ảnh minh chứng');
      const uploaded = await Promise.all(
        cleaned.map((photo) =>
          this.storeEvidencePhoto(`attendance/${employeeId}/correction`, photo),
        ),
      );
      nextKeys = [...keptKeys, ...uploaded];
    } else if (dto.evidencePhoto?.trim()) {
      if (!isValidEvidenceImageValue(dto.evidencePhoto)) {
        throw new BadRequestException(
          'Ảnh minh chứng không hợp lệ (cần ảnh base64 hoặc URL hợp lệ)',
        );
      }
      const uploadedKey = await this.storeEvidencePhoto(
        `attendance/${employeeId}/correction`,
        dto.evidencePhoto,
      );
      if (keptKeys.length > 0 && !dto.removeEvidencePhotoIndexes?.length) {
        removedKeys.push(keptKeys[0]);
        nextKeys = [uploadedKey, ...keptKeys.slice(1)];
      } else {
        if (keptKeys.length + 1 > 5)
          throw new BadRequestException('Mỗi đơn chỉ hỗ trợ tối đa 5 ảnh minh chứng');
        nextKeys = [...keptKeys, uploadedKey];
      }
    }
    if (nextKeys.length < 1) {
      throw new BadRequestException('Bắt buộc giữ lại hoặc tải lên ít nhất 1 ảnh minh chứng');
    }

    const request = await this.prisma.attendanceCorrectionRequest.update({
      where: { id },
      data: {
        requestType: nextRequestType,
        workScheduleId: nextWorkScheduleId,
        branchId: resolvedBranches.branchId,
        branchLocationId: resolvedBranches.branchLocationId,
        secondBranchId: resolvedBranches.secondBranchId,
        secondBranchLocationId: resolvedBranches.secondBranchLocationId,
        proposedCheckIn: nextProposedCheckIn,
        proposedCheckOut: nextProposedCheckOut,
        proposedCheckIn2: nextProposedCheckIn2,
        proposedCheckOut2: nextProposedCheckOut2,
        overtimeMinutes: nextOvertimeMinutes,
        reason: dto.reason,
        evidencePhotoUrl: nextKeys[0] ?? null,
        evidencePhotoUrls: nextKeys,
        status: 'PENDING',
        reviewedAt: null,
        reviewedById: null,
        reviewNote: null,
      },
      include: CORRECTION_REQUEST_INCLUDE,
    });

    if (removedKeys.length) {
      await Promise.all(removedKeys.map((key) => this.storage.remove(key)));
    }

    await this.prisma.attendanceCorrectionHistory.create({
      data: {
        requestId: id,
        action: 'UPDATED',
        actorId: ctx.actorId,
        note: dto.reason,
        snapshot: {
          previousStatus: before.status,
          requestType: nextRequestType,
          workScheduleId: nextWorkScheduleId,
          branchId: resolvedBranches.branchId,
          secondBranchId: resolvedBranches.secondBranchId,
          proposedCheckIn: request.proposedCheckIn?.toISOString() ?? null,
          proposedCheckOut: request.proposedCheckOut?.toISOString() ?? null,
          proposedCheckIn2: request.proposedCheckIn2?.toISOString() ?? null,
          proposedCheckOut2: request.proposedCheckOut2?.toISOString() ?? null,
          overtimeMinutes: request.overtimeMinutes ?? null,
          evidenceCount: nextKeys.length,
          evidenceAttached: nextKeys.length > 0,
        },
      },
    });
    await this.audit.record({
      action: 'UPDATE',
      entity: 'AttendanceCorrectionRequest',
      entityId: id,
      before: { status: before.status },
      after: { status: request.status, requestType: nextRequestType },
      ctx,
    });
    return this.hydrateCorrectionRequest(request as CorrectionRequestRaw);
  }

  async deleteCorrectionRequest(
    id: string,
    options: { employeeId?: string | null; canDeleteAny: boolean },
    ctx: AuditContext,
  ) {
    const request = await this.prisma.attendanceCorrectionRequest.findUnique({
      where: { id },
    });
    if (!request) throw new NotFoundException('Không tìm thấy đơn xin duyệt công');
    if (!options.canDeleteAny) {
      if (!options.employeeId || request.employeeId !== options.employeeId) {
        throw new ForbiddenException('Bạn chỉ có thể rút đơn của chính mình');
      }
    }
    if (!['PENDING', 'NEEDS_MORE_INFO'].includes(request.status)) {
      throw new ConflictException('Chỉ có thể rút hoặc xóa đơn đang chờ duyệt hoặc cần bổ sung');
    }
    await this.assertWorkDateIsEditable(request.workDate);
    await this.assertPayslipEditableForDate(request.workDate, [request.employeeId]);

    const photoKeys = [
      ...new Set(
        [request.evidencePhotoUrl, ...(request.evidencePhotoUrls ?? [])].filter(
          (key): key is string => Boolean(key),
        ),
      ),
    ];

    await this.prisma.attendanceCorrectionRequest.delete({ where: { id } });

    if (photoKeys.length && typeof this.storage?.remove === 'function') {
      await Promise.all(photoKeys.map((key) => this.storage.remove(key)));
    }

    await this.audit.record({
      action: 'DELETE',
      entity: 'AttendanceCorrectionRequest',
      entityId: id,
      before: {
        employeeId: request.employeeId,
        requestType: request.requestType ?? 'MISSED_PUNCH',
        workDate: request.workDate.toISOString().slice(0, 10),
        status: request.status,
      },
      ctx,
    });

    return { success: true, id };
  }

  async pendingCorrectionRequests(branchIds?: string[]) {
    const requests = await this.prisma.attendanceCorrectionRequest.findMany({
      where: {
        status: 'PENDING',
        ...(branchIds ? this.correctionBranchScopeWhere(branchIds) : {}),
      },
      include: CORRECTION_REQUEST_INCLUDE,
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    return this.hydrateCorrectionRequests(requests as CorrectionRequestRaw[]);
  }

  async listCorrectionRequests(
    query: AttendanceCorrectionQueryDto,
    scopeEmployeeId?: string | null,
    branchIds?: string[],
  ) {
    const andConditions: Prisma.AttendanceCorrectionRequestWhereInput[] = [];

    if (scopeEmployeeId) {
      andConditions.push({ employeeId: scopeEmployeeId });
    } else if (query.employeeId) {
      const ids = query.employeeId.split(',').filter(Boolean);
      if (ids.length === 1) andConditions.push({ employeeId: ids[0] });
      else if (ids.length > 1) andConditions.push({ employeeId: { in: ids } });
    }

    if (branchIds) {
      andConditions.push(this.correctionBranchScopeWhere(branchIds));
    }

    if (query.branchId) {
      andConditions.push({
        OR: [
          { branchId: query.branchId },
          { secondBranchId: query.branchId },
          { employee: this.branchEmployeeWhere([query.branchId]) },
        ],
      });
    }

    if (query.status) {
      andConditions.push({ status: query.status });
    }

    if (query.requestType) {
      andConditions.push({ requestType: query.requestType });
    }

    if (query.from || query.to) {
      const workDateFilter: Prisma.DateTimeFilter = {};
      if (query.from) workDateFilter.gte = workDateFromIsoDate(query.from);
      if (query.to) workDateFilter.lte = workDateFromIsoDate(query.to);
      andConditions.push({ workDate: workDateFilter });
    }

    if (query.search?.trim()) {
      const term = query.search.trim();
      andConditions.push({
        OR: [
          { reason: { contains: term, mode: 'insensitive' } },
          { employee: { fullName: { contains: term, mode: 'insensitive' } } },
          { employee: { employeeNo: { contains: term, mode: 'insensitive' } } },
        ],
      });
    }

    const requests = await this.prisma.attendanceCorrectionRequest.findMany({
      where: andConditions.length ? { AND: andConditions } : {},
      include: CORRECTION_REQUEST_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return this.hydrateCorrectionRequests(requests as CorrectionRequestRaw[]);
  }

  private async resolveLocationInTx(
    tx: Prisma.TransactionClient,
    branchLocationId: string | null | undefined,
    branchId: string | null | undefined,
  ): Promise<string | null> {
    if (branchLocationId) {
      const location = await tx.branchLocation.findFirst({
        where: {
          id: branchLocationId,
          isActive: true,
          branch: { isActive: true },
        },
        select: { id: true },
      });
      if (location) return location.id;
    }
    if (branchId) {
      const location = await tx.branchLocation.findFirst({
        where: {
          branchId,
          isActive: true,
          branch: { isActive: true },
        },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      });
      if (location) return location.id;
    }
    return null;
  }

  async reviewCorrectionRequest(
    id: string,
    dto: ReviewAttendanceCorrectionDto,
    ctx: AuditContext,
    branchIds?: string[],
  ) {
    const request = await this.prisma.attendanceCorrectionRequest.findUnique({
      where: { id },
    });
    if (!request) throw new NotFoundException('Không tìm thấy đơn xin duyệt công');

    if (branchIds) {
      const matchesTargetBranch = Boolean(
        (request.branchId && branchIds.includes(request.branchId)) ||
          (request.secondBranchId && branchIds.includes(request.secondBranchId)),
      );
      if (!matchesTargetBranch) {
        await this.assertEmployeeInBranches(request.employeeId, branchIds);
      }
    }

    if (dto.decision === 'CANCEL_APPROVAL') {
      if (!['APPROVED', 'REJECTED'].includes(request.status)) {
        throw new BadRequestException('Chỉ đơn đã duyệt hoặc từ chối mới có thể duyệt lại');
      }
    } else if (!['PENDING', 'NEEDS_MORE_INFO'].includes(request.status)) {
      throw new BadRequestException('Yêu cầu này đã được xử lý');
    }

    await this.assertWorkDateIsEditable(request.workDate);
    await this.assertPayslipEditableForDate(request.workDate, [request.employeeId]);

    const requestType: AttendanceCorrectionTypeDtoValue =
      (request.requestType as AttendanceCorrectionTypeDtoValue | undefined) ?? 'MISSED_PUNCH';

    if (dto.decision === 'CANCEL_APPROVAL') {
      const wasApproved = request.status === 'APPROVED';
      // Hard Invariant 1: CANCEL_APPROVAL ONLY changes the request status/metadata.
      // Never mutates Attendance, AttendanceSession, or EmployeeDailySchedule.
      await this.prisma.$transaction(async (tx) => {
        await tx.attendanceCorrectionRequest.update({
          where: { id },
          data: {
            status: 'PENDING',
            reviewedAt: null,
            reviewedById: null,
            reviewNote: dto.note ?? null,
            overtimeApprovedMinutes: null,
          },
        });
        await tx.attendanceCorrectionHistory.create({
          data: {
            requestId: id,
            action: 'UPDATED',
            actorId: ctx.actorId,
            note: dto.note ?? null,
            snapshot: {
              requestType,
              operation: 'CANCEL_APPROVAL',
              statusBefore: request.status,
              statusAfter: 'PENDING',
            },
          },
        });
      });

      await this.audit.record({
        action: 'UPDATE',
        entity: 'AttendanceCorrectionRequest',
        entityId: id,
        after: {
          decision: 'CANCEL_APPROVAL',
          requestType,
          note: dto.note,
        },
        ctx,
      });

      if (typeof this.notifications?.notifyEmployee === 'function') {
        const workDateStr = request.workDate.toISOString().slice(0, 10);
        await this.notifications.notifyEmployee(request.employeeId, {
          type: 'ATTENDANCE_CORRECTION_REOPENED',
          title: 'Đơn xin duyệt công được mở duyệt lại',
          body: `Đơn ngày ${workDateStr} đã được chuyển về trạng thái chờ duyệt lại${dto.note ? `: ${dto.note}` : ''}`,
          data: {
            correctionId: id,
            attendanceId: request.attendanceId ?? undefined,
            requestType,
            actionUrl: `/dashboard/phe-duyet?correctionId=${id}`,
          },
        });
      }

      if (wasApproved) {
        await this.safeMarkPayslipNeedsRecalc(
          [request.employeeId],
          request.workDate,
          'attendance:review-correction-reopened',
        );
      }

      const reopened = await this.prisma.attendanceCorrectionRequest.findUniqueOrThrow({
        where: { id },
        include: CORRECTION_REQUEST_INCLUDE,
      });
      return this.hydrateCorrectionRequest(reopened as CorrectionRequestRaw);
    }
    const reviewDecision = dto.decision;
    const timezone = await this.companyTimezone();
    let attendanceId: string | undefined = request.attendanceId ?? undefined;
    let resolvedOvertimeApprovedMinutes: number | null | undefined;

    // Hard Invariant 1: Approving / rejecting / requesting more info ONLY updates
    // AttendanceCorrectionRequest (+ history). EffectiveAttendanceResolver overlays
    // APPROVED requests onto the effective layer without ever overwriting Attendance,
    // AttendanceSession, or EmployeeDailySchedule.
    await this.prisma.$transaction(async (tx) => {
      if (dto.decision === 'APPROVED') {
        if (!attendanceId) {
          const linked = await tx.attendance.findUnique({
            where: {
              employeeId_workDate: {
                employeeId: request.employeeId,
                workDate: request.workDate,
              },
            },
            select: { id: true },
          });
          if (linked) attendanceId = linked.id;
        }

        let effectiveSchedule: {
          id: string;
          name: string;
          startTime: string;
          endTime: string;
          secondStartTime: string | null;
          secondEndTime: string | null;
        } | null = null;

        if (request.workScheduleId) {
          effectiveSchedule = await tx.workSchedule.findUnique({
            where: { id: request.workScheduleId },
            select: {
              id: true,
              name: true,
              startTime: true,
              endTime: true,
              secondStartTime: true,
              secondEndTime: true,
            },
          });
          if (!effectiveSchedule) throw new BadRequestException('Ca làm đã chọn không còn tồn tại');
        }

        // Read-only consistency checks for proposed timestamps
        if (
          request.proposedCheckIn &&
          request.proposedCheckOut &&
          request.proposedCheckOut < request.proposedCheckIn
        ) {
          throw new BadRequestException('Giờ ra ca 1 phải sau giờ vào ca 1');
        }
        if (
          request.proposedCheckIn2 &&
          request.proposedCheckOut2 &&
          request.proposedCheckOut2 < request.proposedCheckIn2
        ) {
          throw new BadRequestException('Giờ ra ca 2 phải sau giờ vào ca 2');
        }

        if (requestType === 'OVERTIME') {
          let computedOt = dto.overtimeApprovedMinutes ?? request.overtimeMinutes ?? null;
          if (computedOt === null) {
            const latestOut = request.proposedCheckOut2 ?? request.proposedCheckOut;
            const latestIn = request.proposedCheckIn2 ?? request.proposedCheckIn;
            if (latestOut) {
              const sched =
                effectiveSchedule ??
                (await this.scheduleResolver?.resolve?.(request.employeeId, request.workDate))
                  ?.workSchedule ??
                null;
              if (sched) {
                const endTime = sched.secondEndTime ?? sched.endTime;
                const [h, m] = endTime.split(':').map(Number);
                computedOt = Math.max(0, minutesInTimeZone(latestOut, timezone) - (h * 60 + m));
              } else if (latestIn) {
                computedOt = Math.max(
                  0,
                  Math.round((latestOut.getTime() - latestIn.getTime()) / 60_000),
                );
              }
            }
          }
          resolvedOvertimeApprovedMinutes = computedOt ?? 0;
        }
      }

      await tx.attendanceCorrectionRequest.update({
        where: { id },
        data: {
          status: reviewDecision,
          reviewedAt: new Date(),
          reviewedById: ctx.actorId,
          reviewNote: dto.note ?? null,
          ...(attendanceId ? { attendanceId } : {}),
          ...(resolvedOvertimeApprovedMinutes !== undefined
            ? { overtimeApprovedMinutes: resolvedOvertimeApprovedMinutes }
            : {}),
        },
      });
      await tx.attendanceCorrectionHistory.create({
        data: {
          requestId: id,
          action:
            dto.decision === 'APPROVED'
              ? 'APPROVED'
              : dto.decision === 'REJECTED'
                ? 'REJECTED'
                : 'REQUESTED_MORE_INFO',
          actorId: ctx.actorId,
          note: dto.note ?? null,
          snapshot: {
            requestType,
            statusBefore: request.status,
            statusAfter: dto.decision,
            ...(resolvedOvertimeApprovedMinutes !== undefined
              ? { overtimeApprovedMinutes: resolvedOvertimeApprovedMinutes }
              : {}),
          },
        },
      });
    });

    await this.audit.record({
      action:
        dto.decision === 'APPROVED' ? 'APPROVE' : dto.decision === 'REJECTED' ? 'REJECT' : 'UPDATE',
      entity: 'AttendanceCorrectionRequest',
      entityId: id,
      after: {
        decision: dto.decision,
        requestType,
        note: dto.note,
        ...(resolvedOvertimeApprovedMinutes !== undefined
          ? { overtimeApprovedMinutes: resolvedOvertimeApprovedMinutes }
          : {}),
      },
      ctx,
    });

    if (typeof this.notifications?.notifyEmployee === 'function') {
      const workDateStr = request.workDate.toISOString().slice(0, 10);
      await this.notifications.notifyEmployee(request.employeeId, {
        type:
          dto.decision === 'APPROVED'
            ? 'ATTENDANCE_CORRECTION_APPROVED'
            : dto.decision === 'REJECTED'
              ? 'ATTENDANCE_CORRECTION_REJECTED'
              : 'ATTENDANCE_CORRECTION_NEEDS_MORE_INFO',
        title:
          dto.decision === 'APPROVED'
            ? 'Đơn xin duyệt công đã được duyệt'
            : dto.decision === 'REJECTED'
              ? 'Đơn xin duyệt công bị từ chối'
              : 'Đơn xin duyệt công cần bổ sung',
        body:
          dto.decision === 'APPROVED'
            ? `Đơn ngày ${workDateStr} của bạn đã được duyệt`
            : dto.decision === 'REJECTED'
              ? `Đơn ngày ${workDateStr} bị từ chối${dto.note ? `: ${dto.note}` : ''}`
              : `Vui lòng bổ sung thông tin cho đơn ngày ${workDateStr}${dto.note ? `: ${dto.note}` : ''}`,
        data: {
          correctionId: id,
          attendanceId,
          requestType,
          actionUrl: `/dashboard/phe-duyet?correctionId=${id}`,
        },
      });
    }

    if (dto.decision === 'APPROVED') {
      await this.safeEnsurePayslipDraft(
        request.employeeId,
        request.workDate,
        'attendance:review-correction-approved',
      );
      await this.safeMarkPayslipNeedsRecalc(
        [request.employeeId],
        request.workDate,
        'attendance:review-correction-approved',
      );
    }

    const updated = await this.prisma.attendanceCorrectionRequest.findUniqueOrThrow({
      where: { id },
      include: CORRECTION_REQUEST_INCLUDE,
    });
    return this.hydrateCorrectionRequest(updated as CorrectionRequestRaw);
  }

  async correctionRequests(
    attendanceId: string,
    scopeEmployeeId?: string | null,
    includeEvidence = false,
  ) {
    const attendance = await this.prisma.attendance.findUnique({
      where: { id: attendanceId },
      select: { id: true, employeeId: true },
    });
    if (!attendance || (scopeEmployeeId && attendance.employeeId !== scopeEmployeeId))
      throw new NotFoundException('Không tìm thấy bản ghi chấm công');
    const requests = await this.prisma.attendanceCorrectionRequest.findMany({
      where: { attendanceId },
      include: CORRECTION_REQUEST_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    const allowEvidence = includeEvidence || scopeEmployeeId === attendance.employeeId;
    return this.hydrateCorrectionRequests(requests as CorrectionRequestRaw[], allowEvidence);
  }

  toUnifiedWorkApprovalFromCorrection(
    item: Awaited<ReturnType<AttendanceService['hydrateCorrectionRequest']>> & {
      actual?: ResolvedAttendanceDay['actual'] | null;
      effective?: ResolvedAttendanceDay['effective'] | null;
      appliedSources?: ResolvedAttendanceDay['appliedSources'];
    },
  ): UnifiedWorkApprovalItem {
    const workDateStr =
      item.workDate instanceof Date
        ? item.workDate.toISOString().slice(0, 10)
        : String(item.workDate).slice(0, 10);
    return {
      id: item.id,
      source: 'CORRECTION',
      requestType: item.requestType,
      status: item.status,
      employeeId: item.employeeId,
      employee: item.employee ?? {
        id: item.employeeId,
        fullName: '',
        employeeNo: '',
      },
      attendanceId: item.attendanceId ?? null,
      workDate: workDateStr,
      startDate: workDateStr,
      endDate: workDateStr,
      totalDays: 1,
      workScheduleId: item.workScheduleId ?? null,
      workSchedule: item.workSchedule ?? null,
      branchId: item.branchId ?? null,
      branch: item.branch ?? null,
      branchLocationId: item.branchLocationId ?? null,
      branchLocation: item.branchLocation ?? null,
      secondBranchId: item.secondBranchId ?? null,
      secondBranch: item.secondBranch ?? null,
      secondBranchLocationId: item.secondBranchLocationId ?? null,
      secondBranchLocation: item.secondBranchLocation ?? null,
      leaveTypeId: null,
      leaveType: null,
      proposedCheckIn: item.proposedCheckIn ? new Date(item.proposedCheckIn).toISOString() : null,
      proposedCheckOut: item.proposedCheckOut
        ? new Date(item.proposedCheckOut).toISOString()
        : null,
      proposedCheckIn2: item.proposedCheckIn2
        ? new Date(item.proposedCheckIn2).toISOString()
        : null,
      proposedCheckOut2: item.proposedCheckOut2
        ? new Date(item.proposedCheckOut2).toISOString()
        : null,
      overtimeMinutes: item.overtimeMinutes ?? null,
      overtimeApprovedMinutes: item.overtimeApprovedMinutes ?? null,
      reason: item.reason,
      reviewNote: item.reviewNote ?? null,
      reviewedById: item.reviewedById ?? null,
      reviewedBy: item.reviewedBy ?? null,
      reviewedAt: item.reviewedAt ? new Date(item.reviewedAt).toISOString() : null,
      evidencePhoto: item.evidencePhoto ?? null,
      evidencePhotos: item.evidencePhotos ?? [],
      hasEvidencePhoto: Boolean(item.hasEvidencePhoto),
      documentUrl: null,
      history: (item.history ?? []).map((entry) => {
        const meta = parseHistoryChangeMeta(entry.snapshot);
        return {
          id: entry.id,
          action: entry.action,
          note: entry.note ?? null,
          actorId: entry.actorId ?? null,
          actorName: entry.actorName ?? null,
          createdAt: new Date(entry.createdAt).toISOString(),
          ...(meta.editedByManager ? { editedByManager: true } : {}),
          ...(meta.editNote !== null ? { editNote: meta.editNote } : {}),
          ...(meta.changes.length ? { changes: meta.changes } : {}),
        };
      }),
      ...(item.actual !== undefined ? { actual: item.actual } : {}),
      ...(item.effective !== undefined ? { effective: item.effective } : {}),
      ...(item.appliedSources !== undefined ? { appliedSources: item.appliedSources } : {}),
      createdAt: new Date(item.createdAt).toISOString(),
      updatedAt: new Date(item.updatedAt).toISOString(),
    };
  }

  toUnifiedWorkApprovalFromLeave(leave: {
    id: string;
    employeeId: string;
    leaveTypeId: string;
    startDate: Date | string;
    endDate: Date | string;
    reason: string;
    documentUrl?: string | null;
    status: string;
    createdAt: Date | string;
    updatedAt: Date | string;
    evidencePhotos?: string[];
    documentDownloadUrl?: string | null;
    employee?: {
      id: string;
      fullName: string;
      employeeNo: string;
      primaryBranchId?: string | null;
      primaryBranch?: { id: string; name: string } | null;
    } | null;
    leaveType?: { id: string; name: string; requiresDoc: boolean } | null;
    events?: Array<{
      id: string;
      action: string;
      comment?: string | null;
      details?: unknown;
      editedByManager?: boolean;
      editNote?: string | null;
      changes?: WorkApprovalHistoryChange[];
      actorUserId?: string | null;
      actor?: { id: string; fullName: string } | null;
      createdAt: Date | string;
    }>;
  }): UnifiedWorkApprovalItem {
    const startDateObj = new Date(leave.startDate);
    const endDateObj = new Date(leave.endDate);
    const startStr = startDateObj.toISOString().slice(0, 10);
    const endStr = endDateObj.toISOString().slice(0, 10);
    const totalDays = Math.max(
      1,
      Math.floor(
        (Date.UTC(endDateObj.getUTCFullYear(), endDateObj.getUTCMonth(), endDateObj.getUTCDate()) -
          Date.UTC(
            startDateObj.getUTCFullYear(),
            startDateObj.getUTCMonth(),
            startDateObj.getUTCDate(),
          )) /
          86_400_000,
      ) + 1,
    );
    const events = leave.events ?? [];
    const latestDecisionEvent = [...events]
      .reverse()
      .find((event) => ['APPROVED', 'REJECTED', 'NEEDS_MORE_INFO'].includes(event.action));
    const photos = leave.evidencePhotos ?? [];
    return {
      id: leave.id,
      source: 'LEAVE',
      requestType: 'LEAVE',
      status: leave.status as UnifiedWorkApprovalStatus,
      employeeId: leave.employeeId,
      employee: leave.employee
        ? {
            id: leave.employee.id,
            fullName: leave.employee.fullName,
            employeeNo: leave.employee.employeeNo,
            primaryBranchId: leave.employee.primaryBranchId ?? null,
          }
        : { id: leave.employeeId, fullName: '', employeeNo: '' },
      attendanceId: null,
      workDate: startStr,
      startDate: startStr,
      endDate: endStr,
      totalDays,
      workScheduleId: null,
      workSchedule: null,
      branchId: leave.employee?.primaryBranchId ?? null,
      branch: leave.employee?.primaryBranch ?? null,
      branchLocationId: null,
      branchLocation: null,
      secondBranchId: null,
      secondBranch: null,
      secondBranchLocationId: null,
      secondBranchLocation: null,
      leaveTypeId: leave.leaveTypeId,
      leaveType: leave.leaveType ?? null,
      proposedCheckIn: null,
      proposedCheckOut: null,
      proposedCheckIn2: null,
      proposedCheckOut2: null,
      overtimeMinutes: null,
      overtimeApprovedMinutes: null,
      reason: leave.reason,
      reviewNote: latestDecisionEvent?.comment ?? null,
      reviewedById: latestDecisionEvent?.actor?.id ?? latestDecisionEvent?.actorUserId ?? null,
      reviewedBy: latestDecisionEvent?.actor ?? null,
      reviewedAt: latestDecisionEvent
        ? new Date(latestDecisionEvent.createdAt).toISOString()
        : null,
      evidencePhoto: photos[0] ?? null,
      evidencePhotos: photos,
      hasEvidencePhoto: photos.length > 0 || Boolean(leave.documentUrl),
      documentUrl: leave.documentUrl ?? null,
      ...(leave.documentDownloadUrl !== undefined
        ? { documentDownloadUrl: leave.documentDownloadUrl }
        : {}),
      history: events.map((event) => {
        const meta = parseHistoryChangeMeta(event.details);
        const editedByManager = Boolean(event.editedByManager || meta.editedByManager);
        const editNote = event.editNote ?? meta.editNote;
        const changes = event.changes?.length ? event.changes : meta.changes;
        return {
          id: event.id,
          action: event.action,
          note: event.comment ?? null,
          actorId: event.actor?.id ?? event.actorUserId ?? null,
          actorName: event.actor?.fullName ?? null,
          createdAt: new Date(event.createdAt).toISOString(),
          ...(editedByManager ? { editedByManager: true } : {}),
          ...(editNote !== null && editNote !== undefined ? { editNote } : {}),
          ...(changes.length ? { changes } : {}),
        };
      }),
      createdAt: new Date(leave.createdAt).toISOString(),
      updatedAt: new Date(leave.updatedAt).toISOString(),
    };
  }

  private emptyCountsByStatus(): WorkApprovalCountsByStatus {
    return {
      ALL: 0,
      PENDING: 0,
      NEEDS_MORE_INFO: 0,
      APPROVED: 0,
      REJECTED: 0,
      WITHDRAWN: 0,
    };
  }

  /**
   * Item 1023: gắn mã ngắn (tiền tố nguồn + đuôi ID). Kiểm tra trùng đuôi trên toàn bảng nguồn
   * (không chỉ trang hiện tại) và tự kéo dài đến khi duy nhất.
   */
  async attachWorkApprovalCodes<
    T extends { id: string; source: WorkApprovalCodeSource; code?: string },
  >(items: T[]): Promise<T[]> {
    // Bảng cố định theo nguồn, tham số hóa qua tagged template (không nội suy SQL).
    const duplicatedTails = (source: WorkApprovalCodeSource, length: number, tails: string[]) => {
      if (source === 'ATTENDANCE') {
        return this.prisma.$queryRaw<
          Array<{ tail: string }>
        >`SELECT right(id, ${length}::int) AS tail FROM "attendances" WHERE right(id, ${length}::int) = ANY(${tails}::text[]) GROUP BY 1 HAVING count(*) > 1`;
      }
      if (source === 'CORRECTION') {
        return this.prisma.$queryRaw<
          Array<{ tail: string }>
        >`SELECT right(id, ${length}::int) AS tail FROM "attendance_correction_requests" WHERE right(id, ${length}::int) = ANY(${tails}::text[]) GROUP BY 1 HAVING count(*) > 1`;
      }
      return this.prisma.$queryRaw<
        Array<{ tail: string }>
      >`SELECT right(id, ${length}::int) AS tail FROM "leave_requests" WHERE right(id, ${length}::int) = ANY(${tails}::text[]) GROUP BY 1 HAVING count(*) > 1`;
    };
    for (const source of new Set(items.map((item) => item.source))) {
      let pending = items.filter((item) => item.source === source && item.id);
      try {
        for (
          let length = WORK_APPROVAL_CODE_MIN_LENGTH;
          pending.length > 0 && pending.some((item) => item.id.length > length);
          length += 2
        ) {
          const tails = [...new Set(pending.map((item) => item.id.slice(-length)))];
          const rows = await duplicatedTails(source, length, tails);
          const duplicated = new Set(rows.map((row) => row.tail));
          for (const item of pending) {
            if (!duplicated.has(item.id.slice(-length))) {
              item.code = formatWorkApprovalCode(source, item.id, length);
            }
          }
          pending = pending.filter((item) => duplicated.has(item.id.slice(-length)));
        }
        for (const item of pending)
          item.code = formatWorkApprovalCode(source, item.id, item.id.length);
      } catch (error) {
        this.logger.warn(`attachWorkApprovalCodes(${source}) fallback: ${String(error)}`);
        for (const item of pending) item.code ??= formatWorkApprovalCode(source, item.id);
      }
    }
    return items;
  }

  async listWorkApprovalRequests(
    query: WorkApprovalQueryDto,
    scope: {
      includeAttendance?: boolean;
      correctionEmployeeId?: string | null;
      correctionBranchIds?: string[];
      attendanceEmployeeId?: string | null;
      attendanceBranchIds?: string[];
      includeLeave: boolean;
      leaveEmployeeId?: string | null;
      leaveBranchIds?: string[];
      forceMeta?: boolean;
    },
  ): Promise<UnifiedWorkApprovalItem[] | WorkApprovalListResponse> {
    const sources = parseWorkApprovalCsv(query.source, WORK_APPROVAL_SOURCE_VALUES, 'source');
    const statuses = parseWorkApprovalCsv(query.status, WORK_APPROVAL_STATUS_VALUES, 'status');
    const requestTypes = parseWorkApprovalCsv(
      query.requestType,
      WORK_APPROVAL_REQUEST_TYPE_VALUES,
      'requestType',
    );
    const categories = parseWorkApprovalCsv(
      query.category,
      WORK_APPROVAL_CATEGORY_VALUES,
      'category',
    );

    const wantMeta = Boolean(
      scope.forceMeta ||
        query.includeMeta === 'true' ||
        query.includeMeta === '1' ||
        query.page !== undefined ||
        query.pageSize !== undefined,
    );
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize ?? 50));

    const allowAttendance = scope.includeAttendance !== false;
    const sourceAllowed = (src: WorkApprovalSourceDtoValue) =>
      sources.length === 0 || sources.includes(src);

    const correctionTypeFilter = requestTypes.filter((t) =>
      (ATTENDANCE_CORRECTION_TYPE_VALUES as readonly string[]).includes(t),
    ) as AttendanceCorrectionTypeDtoValue[];
    const wantCorrection =
      allowAttendance &&
      sourceAllowed('CORRECTION') &&
      (requestTypes.length === 0 || correctionTypeFilter.length > 0) &&
      (categories.length === 0 ||
        categories.some((c) =>
          ['MISSED_PUNCH', 'SCHEDULE_CHANGE', 'LATE_EARLY', 'OVERTIME'].includes(c),
        ));

    const wantLeave =
      scope.includeLeave &&
      sourceAllowed('LEAVE') &&
      (requestTypes.length === 0 || requestTypes.includes('LEAVE')) &&
      (categories.length === 0 || categories.includes('LEAVE'));

    const attendanceRequestTypes = requestTypes.filter((t) => t !== 'LEAVE');
    const attendanceCategories = categories.filter((c) => c !== 'LEAVE');
    const wantAttendance =
      allowAttendance &&
      sourceAllowed('ATTENDANCE') &&
      (requestTypes.length === 0 || attendanceRequestTypes.length > 0) &&
      (categories.length === 0 || attendanceCategories.length > 0);

    type PendingUnifiedEntry = {
      item: UnifiedWorkApprovalItem;
      rawPhotoKeys: string[];
      correctionHistoryActorIds?: Array<string | null | undefined>;
      attendanceIdForHistory?: string;
    };

    const [correctionEntries, leaveEntries, attendanceEntries] = await Promise.all([
      wantCorrection
        ? this.listCorrectionEntriesForUnified(
            query,
            correctionTypeFilter,
            categories,
            scope.correctionEmployeeId,
            scope.correctionBranchIds,
          )
        : Promise.resolve<PendingUnifiedEntry[]>([]),
      wantLeave
        ? this.listLeaveEntriesForUnified(query, scope.leaveEmployeeId, scope.leaveBranchIds)
        : Promise.resolve<PendingUnifiedEntry[]>([]),
      wantAttendance
        ? this.listAttendanceEntriesForUnified(
            query,
            attendanceRequestTypes,
            attendanceCategories,
            scope.attendanceEmployeeId ?? scope.correctionEmployeeId,
            scope.attendanceBranchIds ?? scope.correctionBranchIds,
          )
        : Promise.resolve<PendingUnifiedEntry[]>([]),
    ]);

    const allPreStatusEntries: PendingUnifiedEntry[] = [
      ...correctionEntries,
      ...leaveEntries,
      ...attendanceEntries,
    ];

    // Compute countsByStatus BEFORE status filtering so tab badges stay accurate
    const countsByStatus = this.emptyCountsByStatus();
    countsByStatus.ALL = allPreStatusEntries.length;
    for (const entry of allPreStatusEntries) {
      const st = entry.item.status;
      if (st in countsByStatus) {
        countsByStatus[st] += 1;
      }
    }

    const filteredEntries =
      statuses.length > 0
        ? allPreStatusEntries.filter((entry) => statuses.includes(entry.item.status))
        : allPreStatusEntries;

    filteredEntries.sort((a, b) => {
      const timeDiff = new Date(b.item.createdAt).getTime() - new Date(a.item.createdAt).getTime();
      if (timeDiff !== 0) return timeDiff;
      const dateDiff = b.item.workDate.localeCompare(a.item.workDate);
      if (dateDiff !== 0) return dateDiff;
      return b.item.id.localeCompare(a.item.id);
    });

    const total = filteredEntries.length;
    const sliced = wantMeta
      ? filteredEntries.slice((page - 1) * pageSize, page * pageSize)
      : filteredEntries.slice(0, 200);

    // Batch resolve correction history actor names & attendance audit logs for the returned slice
    const correctionActorIds = sliced.flatMap((entry) => entry.correctionHistoryActorIds ?? []);
    const attendanceHistoryIds = sliced
      .map((entry) => entry.attendanceIdForHistory)
      .filter((id): id is string => Boolean(id));

    const [actorNameById, attendanceHistoryById, resolvedDayMap] = await Promise.all([
      this.resolveActorNames(correctionActorIds),
      this.batchAttendanceApprovalHistories(attendanceHistoryIds),
      allowAttendance && sliced.length > 0
        ? this.getEffectiveResolver().resolveKeys(
            sliced.map((entry) => ({
              employeeId: entry.item.employeeId,
              workDate: entry.item.workDate,
            })),
          )
        : Promise.resolve(new Map<string, ResolvedAttendanceDay>()),
    ]);

    const items = await Promise.all(
      sliced.map(async (entry) => {
        const presigned =
          entry.rawPhotoKeys.length && typeof this.storage?.presignedDownload === 'function'
            ? await Promise.all(
                entry.rawPhotoKeys.map((key) =>
                  /^https?:\/\//i.test(key)
                    ? Promise.resolve(key)
                    : this.storage.presignedDownload(key),
                ),
              )
            : [];

        const item = { ...entry.item };
        const dayKey = `${item.employeeId}:${item.workDate.slice(0, 10)}`;
        const resolvedDay = resolvedDayMap.get(dayKey);
        if (resolvedDay) {
          item.actual = resolvedDay.actual;
          item.effective = resolvedDay.effective;
          item.appliedSources = resolvedDay.appliedSources;
          if (item.attendanceApproval) {
            item.attendanceApproval = {
              ...item.attendanceApproval,
              actual: resolvedDay.actual,
              effective: resolvedDay.effective,
              appliedSources: resolvedDay.appliedSources,
            };
          }
        }
        if (
          item.source === 'LEAVE' &&
          item.documentUrl &&
          !item.documentDownloadUrl &&
          typeof this.storage?.presignedDownload === 'function'
        ) {
          item.documentDownloadUrl = /^https?:\/\//i.test(item.documentUrl)
            ? item.documentUrl
            : await this.storage.presignedDownload(item.documentUrl);
        }
        if (entry.rawPhotoKeys.length > 0) {
          item.evidencePhoto = presigned[0] ?? null;
          item.evidencePhotos = presigned;
          item.hasEvidencePhoto = true;
          if (item.attendanceApproval) {
            item.attendanceApproval = {
              ...item.attendanceApproval,
              approvalEvidencePhotos: presigned,
            };
          }
        }
        if (item.source === 'CORRECTION' && item.history.length > 0) {
          item.history = item.history.map((h) => ({
            ...h,
            actorName: h.actorName ?? (h.actorId ? (actorNameById.get(h.actorId) ?? null) : null),
          }));
        }
        if (entry.attendanceIdForHistory) {
          item.history = attendanceHistoryById.get(entry.attendanceIdForHistory) ?? [];
        }
        return item;
      }),
    );

    await this.attachWorkApprovalCodes(items);

    if (wantMeta) {
      return {
        items,
        total,
        page,
        pageSize,
        totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
        countsByStatus,
      };
    }

    return items;
  }

  private async batchAttendanceApprovalHistories(
    attendanceIds: string[],
  ): Promise<Map<string, UnifiedWorkApprovalItem['history']>> {
    const map = new Map<string, UnifiedWorkApprovalItem['history']>();
    if (!attendanceIds.length || typeof this.prisma.auditLog?.findMany !== 'function') {
      return map;
    }
    const logs = await this.prisma.auditLog.findMany({
      where: {
        entity: 'AttendanceApprovalRequest',
        entityId: { in: attendanceIds },
      },
      select: {
        id: true,
        entityId: true,
        action: true,
        actorId: true,
        after: true,
        createdAt: true,
        actor: { select: { id: true, fullName: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    for (const log of logs) {
      if (!log.entityId) continue;
      const after =
        log.after && typeof log.after === 'object' && !Array.isArray(log.after)
          ? (log.after as Record<string, unknown>)
          : {};
      const operation = typeof after.operation === 'string' ? after.operation : undefined;
      const action =
        operation ??
        (after.action === 'CANCEL_APPROVAL'
          ? 'CANCEL_APPROVAL'
          : log.action === 'APPROVE'
            ? 'APPROVED'
            : log.action === 'REJECT'
              ? 'REJECTED'
              : log.action);
      const note = typeof after.note === 'string' ? after.note : null;
      const meta = parseHistoryChangeMeta(after);
      const editNote = meta.editNote ?? (meta.editedByManager ? note : null);
      const list = map.get(log.entityId) ?? [];
      list.push({
        id: log.id,
        action,
        note,
        actorId: log.actor?.id ?? log.actorId ?? null,
        actorName: log.actor?.fullName ?? null,
        createdAt: new Date(log.createdAt).toISOString(),
        ...(meta.editedByManager ? { editedByManager: true } : {}),
        ...(editNote !== null ? { editNote } : {}),
        ...(meta.changes.length ? { changes: meta.changes } : {}),
      });
      map.set(log.entityId, list);
    }
    return map;
  }

  private async listCorrectionEntriesForUnified(
    query: WorkApprovalQueryDto,
    correctionTypeFilter: AttendanceCorrectionTypeDtoValue[],
    categories: WorkApprovalCategoryDtoValue[],
    scopeEmployeeId?: string | null,
    branchIds?: string[],
  ): Promise<
    Array<{
      item: UnifiedWorkApprovalItem;
      rawPhotoKeys: string[];
      correctionHistoryActorIds: Array<string | null | undefined>;
    }>
  > {
    const andConditions: Prisma.AttendanceCorrectionRequestWhereInput[] = [];

    if (scopeEmployeeId) {
      andConditions.push({ employeeId: scopeEmployeeId });
    } else if (query.employeeId) {
      const ids = query.employeeId.split(',').filter(Boolean);
      if (ids.length === 1) andConditions.push({ employeeId: ids[0] });
      else if (ids.length > 1) andConditions.push({ employeeId: { in: ids } });
    }

    if (branchIds) {
      andConditions.push(this.correctionBranchScopeWhere(branchIds));
    }

    if (query.branchId) {
      andConditions.push({
        OR: [
          { branchId: query.branchId },
          { secondBranchId: query.branchId },
          { employee: this.branchEmployeeWhere([query.branchId]) },
        ],
      });
    }

    if (correctionTypeFilter.length === 1) {
      andConditions.push({ requestType: correctionTypeFilter[0] });
    } else if (correctionTypeFilter.length > 1) {
      andConditions.push({ requestType: { in: correctionTypeFilter } });
    }

    if (query.from || query.to) {
      const workDateFilter: Prisma.DateTimeFilter = {};
      if (query.from) workDateFilter.gte = workDateFromIsoDate(query.from);
      if (query.to) workDateFilter.lte = workDateFromIsoDate(query.to);
      andConditions.push({ workDate: workDateFilter });
    }

    if (query.search?.trim()) {
      const term = query.search.trim();
      andConditions.push({
        OR: [
          { reason: { contains: term, mode: 'insensitive' } },
          { employee: { fullName: { contains: term, mode: 'insensitive' } } },
          { employee: { employeeNo: { contains: term, mode: 'insensitive' } } },
        ],
      });
    }

    const requests = (await this.prisma.attendanceCorrectionRequest.findMany({
      where: andConditions.length ? { AND: andConditions } : {},
      include: CORRECTION_REQUEST_INCLUDE,
      orderBy: { createdAt: 'desc' },
    })) as CorrectionRequestRaw[];

    return requests
      .filter((request) => {
        const reqType = (request.requestType ?? 'MISSED_PUNCH') as AttendanceCorrectionTypeDtoValue;
        if (correctionTypeFilter.length > 0 && !correctionTypeFilter.includes(reqType)) {
          return false;
        }
        if (categories.length > 0 && !categories.includes(workApprovalCategoryForType(reqType))) {
          return false;
        }
        return true;
      })
      .map((request) => {
        const rawPhotoKeys =
          Array.isArray(request.evidencePhotoUrls) && request.evidencePhotoUrls.length > 0
            ? request.evidencePhotoUrls
            : request.evidencePhotoUrl
              ? [request.evidencePhotoUrl]
              : [];
        const workDateStr =
          request.workDate instanceof Date
            ? request.workDate.toISOString().slice(0, 10)
            : String(request.workDate).slice(0, 10);
        const item: UnifiedWorkApprovalItem = {
          id: request.id,
          source: 'CORRECTION',
          requestType: (request.requestType ?? 'MISSED_PUNCH') as AttendanceCorrectionTypeDtoValue,
          status: request.status,
          employeeId: request.employeeId,
          employee: request.employee ?? {
            id: request.employeeId,
            fullName: '',
            employeeNo: '',
          },
          attendanceId: request.attendanceId ?? null,
          workDate: workDateStr,
          startDate: workDateStr,
          endDate: workDateStr,
          totalDays: 1,
          workScheduleId: request.workScheduleId ?? null,
          workSchedule: request.workSchedule ?? null,
          branchId: request.branchId ?? null,
          branch: request.branch ?? null,
          branchLocationId: request.branchLocationId ?? null,
          branchLocation: request.branchLocation ?? null,
          secondBranchId: request.secondBranchId ?? null,
          secondBranch: request.secondBranch ?? null,
          secondBranchLocationId: request.secondBranchLocationId ?? null,
          secondBranchLocation: request.secondBranchLocation ?? null,
          leaveTypeId: null,
          leaveType: null,
          proposedCheckIn: request.proposedCheckIn
            ? new Date(request.proposedCheckIn).toISOString()
            : null,
          proposedCheckOut: request.proposedCheckOut
            ? new Date(request.proposedCheckOut).toISOString()
            : null,
          proposedCheckIn2: request.proposedCheckIn2
            ? new Date(request.proposedCheckIn2).toISOString()
            : null,
          proposedCheckOut2: request.proposedCheckOut2
            ? new Date(request.proposedCheckOut2).toISOString()
            : null,
          overtimeMinutes: request.overtimeMinutes ?? null,
          overtimeApprovedMinutes: request.overtimeApprovedMinutes ?? null,
          reason: request.reason,
          reviewNote: request.reviewNote ?? null,
          reviewedById: request.reviewedById ?? null,
          reviewedBy: request.reviewedBy ?? null,
          reviewedAt: request.reviewedAt ? new Date(request.reviewedAt).toISOString() : null,
          evidencePhoto: null,
          evidencePhotos: [],
          hasEvidencePhoto: rawPhotoKeys.length > 0,
          documentUrl: null,
          history: (request.history ?? []).map((entry) => {
            const meta = parseHistoryChangeMeta(entry.snapshot);
            return {
              id: entry.id,
              action: entry.action,
              note: entry.note ?? null,
              actorId: entry.actorId ?? null,
              actorName: entry.actorName ?? null,
              createdAt: new Date(entry.createdAt).toISOString(),
              ...(meta.editedByManager ? { editedByManager: true } : {}),
              ...(meta.editNote !== null ? { editNote: meta.editNote } : {}),
              ...(meta.changes.length ? { changes: meta.changes } : {}),
            };
          }),
          createdAt: new Date(request.createdAt).toISOString(),
          updatedAt: new Date(request.updatedAt).toISOString(),
        };
        return {
          item,
          rawPhotoKeys,
          correctionHistoryActorIds: (request.history ?? []).map((entry) => entry.actorId),
        };
      });
  }

  private async listLeaveEntriesForUnified(
    query: WorkApprovalQueryDto,
    scopeEmployeeId?: string | null,
    branchIds?: string[],
  ): Promise<
    Array<{
      item: UnifiedWorkApprovalItem;
      rawPhotoKeys: string[];
    }>
  > {
    const andConditions: Prisma.LeaveRequestWhereInput[] = [{ status: { not: 'DELETED' } }];

    if (scopeEmployeeId) {
      andConditions.push({ employeeId: scopeEmployeeId });
    } else if (query.employeeId) {
      const ids = query.employeeId.split(',').filter(Boolean);
      if (ids.length === 1) andConditions.push({ employeeId: ids[0] });
      else if (ids.length > 1) andConditions.push({ employeeId: { in: ids } });
    }

    if (branchIds) {
      andConditions.push({ employee: this.branchEmployeeWhere(branchIds) });
    }

    if (query.branchId) {
      andConditions.push({
        employee: this.branchEmployeeWhere([query.branchId]),
      });
    }

    if (query.from) {
      andConditions.push({ endDate: { gte: workDateFromIsoDate(query.from) } });
    }
    if (query.to) {
      andConditions.push({ startDate: { lte: workDateFromIsoDate(query.to) } });
    }

    if (query.search?.trim()) {
      const term = query.search.trim();
      andConditions.push({
        OR: [
          { reason: { contains: term, mode: 'insensitive' } },
          { employee: { fullName: { contains: term, mode: 'insensitive' } } },
          { employee: { employeeNo: { contains: term, mode: 'insensitive' } } },
          { leaveType: { name: { contains: term, mode: 'insensitive' } } },
        ],
      });
    }

    const leaves = await this.prisma.leaveRequest.findMany({
      where: { AND: andConditions },
      include: {
        employee: {
          select: {
            id: true,
            fullName: true,
            employeeNo: true,
            primaryBranchId: true,
            primaryBranch: { select: { id: true, name: true } },
          },
        },
        leaveType: { select: { id: true, name: true, requiresDoc: true } },
        events: {
          orderBy: { createdAt: 'asc' },
          include: { actor: { select: { id: true, fullName: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return leaves
      .filter((leave) => leave.status !== 'DELETED')
      .map((leave) => ({
        item: this.toUnifiedWorkApprovalFromLeave({
          ...leave,
          evidencePhotos: [],
        }),
        rawPhotoKeys: leave.evidencePhotoUrls ?? [],
      }));
  }

  private async listAttendanceEntriesForUnified(
    query: WorkApprovalQueryDto,
    attendanceRequestTypes: WorkApprovalRequestTypeDtoValue[],
    attendanceCategories: WorkApprovalCategoryDtoValue[],
    scopeEmployeeId?: string | null,
    branchIds?: string[],
  ): Promise<
    Array<{
      item: UnifiedWorkApprovalItem;
      rawPhotoKeys: string[];
      attendanceIdForHistory: string;
    }>
  > {
    if (typeof this.prisma.attendance?.findMany !== 'function') {
      return [];
    }

    const andConditions: Prisma.AttendanceWhereInput[] = [
      {
        OR: [
          { exceptionType: { not: null } },
          { approvalRequestNote: { not: null } },
          { approvalStatus: { not: 'APPROVED' } },
          { approvalUpdate: { not: Prisma.JsonNull } },
        ],
      },
    ];

    if (scopeEmployeeId) {
      andConditions.push({ employeeId: scopeEmployeeId });
    } else if (query.employeeId) {
      const ids = query.employeeId.split(',').filter(Boolean);
      if (ids.length === 1) andConditions.push({ employeeId: ids[0] });
      else if (ids.length > 1) andConditions.push({ employeeId: { in: ids } });
    }

    if (query.from || query.to) {
      const workDateFilter: Prisma.DateTimeFilter = {};
      if (query.from) workDateFilter.gte = workDateFromIsoDate(query.from);
      if (query.to) workDateFilter.lte = workDateFromIsoDate(query.to);
      andConditions.push({ workDate: workDateFilter });
    }

    const exceptionWhere: Prisma.AttendanceExceptionRequestWhereInput[] = [];
    if (scopeEmployeeId) {
      exceptionWhere.push({ employeeId: scopeEmployeeId });
    } else if (query.employeeId) {
      const ids = query.employeeId.split(',').filter(Boolean);
      if (ids.length === 1) exceptionWhere.push({ employeeId: ids[0] });
      else if (ids.length > 1) exceptionWhere.push({ employeeId: { in: ids } });
    }
    if (query.from || query.to) {
      const workDateFilter: Prisma.DateTimeFilter = {};
      if (query.from) workDateFilter.gte = workDateFromIsoDate(query.from);
      if (query.to) workDateFilter.lte = workDateFromIsoDate(query.to);
      exceptionWhere.push({ workDate: workDateFilter });
    }

    const [candidates, exceptionRequests] = await Promise.all([
      this.prisma.attendance.findMany({
        where: { AND: andConditions },
        include: {
          employee: {
            select: {
              id: true,
              fullName: true,
              employeeNo: true,
              primaryBranchId: true,
              primaryBranch: { select: { id: true, name: true } },
              branchAssignments: { select: { branchId: true } },
            },
          },
          sessions: {
            orderBy: { sequence: 'asc' },
            select: {
              id: true,
              sequence: true,
              checkInAt: true,
              checkOutAt: true,
              checkInLocationId: true,
              checkOutLocationId: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      typeof this.prisma.attendanceExceptionRequest?.findMany === 'function'
        ? this.prisma.attendanceExceptionRequest.findMany({
            where: exceptionWhere.length ? { AND: exceptionWhere } : {},
            include: {
              employee: {
                select: {
                  id: true,
                  fullName: true,
                  employeeNo: true,
                  primaryBranchId: true,
                  primaryBranch: { select: { id: true, name: true } },
                  branchAssignments: { select: { branchId: true } },
                },
              },
              attendance: {
                include: {
                  sessions: {
                    orderBy: { sequence: 'asc' },
                    select: {
                      id: true,
                      sequence: true,
                      checkInAt: true,
                      checkOutAt: true,
                      checkInLocationId: true,
                      checkOutLocationId: true,
                    },
                  },
                },
              },
            },
            orderBy: { createdAt: 'desc' },
          })
        : Promise.resolve([]),
    ]);

    if (!candidates.length && !exceptionRequests.length) return [];

    // Load related AttendanceCorrectionRequests for deduplication (handles both tagged & legacy rows)
    const candidateIds = candidates.map((r) => r.id);
    const candidateEmployeeIds = [...new Set(candidates.map((r) => r.employeeId))];
    const candidateWorkDates = candidates.map((r) => r.workDate);

    const relatedCorrections =
      typeof this.prisma.attendanceCorrectionRequest?.findMany === 'function'
        ? await this.prisma.attendanceCorrectionRequest.findMany({
            where: {
              OR: [
                { attendanceId: { in: candidateIds } },
                {
                  employeeId: { in: candidateEmployeeIds },
                  workDate: { in: candidateWorkDates },
                },
              ],
            },
            select: {
              id: true,
              attendanceId: true,
              employeeId: true,
              workDate: true,
              requestType: true,
              status: true,
              reason: true,
              reviewNote: true,
            },
          })
        : [];

    const correctionsByAttendanceId = new Map<string, typeof relatedCorrections>();
    const correctionsByEmpDate = new Map<string, typeof relatedCorrections>();
    for (const corr of relatedCorrections) {
      if (corr.attendanceId) {
        const list = correctionsByAttendanceId.get(corr.attendanceId) ?? [];
        list.push(corr);
        correctionsByAttendanceId.set(corr.attendanceId, list);
      }
      const workDateKey = `${corr.employeeId}:${new Date(corr.workDate).toISOString().slice(0, 10)}`;
      const list = correctionsByEmpDate.get(workDateKey) ?? [];
      list.push(corr);
      correctionsByEmpDate.set(workDateKey, list);
    }

    // Filter down to truly independent attendance approvals (excluding normal rows & correction duplicates)
    type QualifiedCandidate = {
      record: (typeof candidates)[number];
      approvalUpdate: AttendanceApprovalUpdate;
      independentItems: NonNullable<AttendanceApprovalUpdate['items']>;
      isManualAttendance: boolean;
    };
    const qualified: QualifiedCandidate[] = [];

    for (const record of candidates) {
      const approvalUpdate =
        record.approvalUpdate &&
        typeof record.approvalUpdate === 'object' &&
        !Array.isArray(record.approvalUpdate)
          ? (record.approvalUpdate as unknown as AttendanceApprovalUpdate)
          : {};
      const rawItems = Array.isArray(approvalUpdate.items) ? approvalUpdate.items : [];
      const workDateStr = new Date(record.workDate).toISOString().slice(0, 10);
      const linkedCorrections = [
        ...(correctionsByAttendanceId.get(record.id) ?? []),
        ...(correctionsByEmpDate.get(`${record.employeeId}:${workDateStr}`) ?? []),
      ];

      const isItemShadowedByCorrection = (
        item: NonNullable<AttendanceApprovalUpdate['items']>[number],
      ): boolean => {
        if (item.fromCorrectionId || item.source === 'CORRECTION') {
          return true;
        }
        // Legacy rows approved by reviewCorrectionRequest before fromCorrectionId existed:
        // reviewCorrectionRequest only writes APPROVED LATE_ARRIVAL/EARLY_LEAVE/OVERTIME items
        // without setting Attendance.exceptionType to that type.
        const isDistinctFromAttendanceException =
          !record.exceptionType || record.exceptionType !== item.type;
        if (
          isDistinctFromAttendanceException &&
          (!record.approvalRequestNote?.trim() || Boolean(record.exceptionType)) &&
          item.decision === 'APPROVED' &&
          linkedCorrections.some(
            (c) =>
              c.status === 'APPROVED' &&
              (c.requestType === item.type ||
                (item.type === 'WRONG_SCHEDULE' && c.requestType === 'SCHEDULE_CHANGE')),
          )
        ) {
          return true;
        }
        return false;
      };

      const independentItems = rawItems.filter((item) => !isItemShadowedByCorrection(item));

      const deviceInfo =
        record.deviceInfo &&
        typeof record.deviceInfo === 'object' &&
        !Array.isArray(record.deviceInfo)
          ? (record.deviceInfo as Record<string, unknown>)
          : {};
      const isManualAttendance = deviceInfo.manualAttendance === true;

      const hasIndependentApproval = Boolean(
        record.exceptionType ||
          record.approvalRequestNote?.trim() ||
          record.approvalStatus !== 'APPROVED' ||
          approvalUpdate.reviewState === 'NEEDS_MORE_INFO' ||
          independentItems.length > 0,
      );

      if (!hasIndependentApproval) continue;

      qualified.push({
        record,
        approvalUpdate,
        independentItems,
        isManualAttendance,
      });
    }

    for (const exc of exceptionRequests) {
      const payload =
        exc.payload && typeof exc.payload === 'object' && !Array.isArray(exc.payload)
          ? (exc.payload as unknown as AttendanceApprovalUpdate)
          : {};
      const mappedApprovalStatus: 'APPROVED' | 'PENDING' | 'REJECTED' =
        exc.status === 'APPROVED' ? 'APPROVED' : exc.status === 'REJECTED' ? 'REJECTED' : 'PENDING';
      const excItem: NonNullable<AttendanceApprovalUpdate['items']>[number] = {
        type: exc.isManualAttendance ? 'MANUAL_ATTENDANCE' : exc.exceptionType,
        decision: mappedApprovalStatus,
        note: exc.reviewNote ?? undefined,
        proposedCheckIn: exc.proposedCheckIn?.toISOString(),
        proposedCheckOut: exc.proposedCheckOut?.toISOString(),
        proposedCheckIn2: exc.proposedCheckIn2?.toISOString(),
        proposedCheckOut2: exc.proposedCheckOut2?.toISOString(),
        workScheduleId: exc.workScheduleId ?? undefined,
        workScheduleName: exc.workScheduleName ?? undefined,
        workScheduleBranchIds: exc.workScheduleBranchIds?.length
          ? exc.workScheduleBranchIds
          : undefined,
        branchLocationId: exc.branchLocationId ?? undefined,
        targetEmployeeId: exc.targetEmployeeId ?? undefined,
        overtimeMinutes: exc.overtimeMinutes ?? undefined,
        overtimeApprovedMinutes: exc.overtimeApprovedMinutes ?? undefined,
        manualScheduleTimes:
          exc.manualScheduleTimes &&
          typeof exc.manualScheduleTimes === 'object' &&
          !Array.isArray(exc.manualScheduleTimes)
            ? (exc.manualScheduleTimes as unknown as AttendanceApprovalUpdate['manualScheduleTimes'])
            : undefined,
        missingPunchPenalty: exc.missingPunchPenalty ?? undefined,
      };
      const approvalUpdate: AttendanceApprovalUpdate = {
        ...payload,
        ...(exc.status === 'NEEDS_MORE_INFO' ? { reviewState: 'NEEDS_MORE_INFO' as const } : {}),
        ...(exc.appliesTo === 'CHECK_IN' || exc.appliesTo === 'CHECK_OUT'
          ? { appliesTo: exc.appliesTo }
          : {}),
        items: [excItem],
      };
      qualified.push({
        record: {
          id: exc.id,
          employeeId: exc.employeeId,
          workDate: exc.workDate,
          checkInAt: exc.attendance?.checkInAt ?? null,
          checkOutAt: exc.attendance?.checkOutAt ?? null,
          checkInLocationId: exc.attendance?.checkInLocationId ?? exc.branchLocationId ?? null,
          checkOutLocationId: exc.attendance?.checkOutLocationId ?? null,
          approvalStatus: mappedApprovalStatus,
          exceptionType: exc.exceptionType,
          approvalRequestNote: exc.note,
          approvalEvidencePhotoUrls: exc.evidencePhotoUrls ?? [],
          manualWorkScheduleId: exc.workScheduleId,
          manualWorkScheduleName: exc.workScheduleName,
          approvalReviewedAt: exc.reviewedAt,
          approvalReviewedById: exc.reviewedById,
          approvalReviewNote: exc.reviewNote,
          createdAt: exc.createdAt,
          employee: exc.employee,
          sessions: exc.attendance?.sessions ?? [],
        } as unknown as (typeof candidates)[number],
        approvalUpdate,
        independentItems: [excItem],
        isManualAttendance: exc.isManualAttendance,
      });
    }

    if (!qualified.length) return [];

    return this.buildAttendanceUnifiedEntries(qualified, {
      query,
      attendanceRequestTypes,
      attendanceCategories,
      branchIds,
    });
  }

  private async buildAttendanceUnifiedEntries(
    qualified: Array<{
      record: {
        id: string;
        employeeId: string;
        workDate: Date;
        checkInAt: Date | null;
        checkOutAt: Date | null;
        checkInLocationId: string | null;
        checkOutLocationId: string | null;
        approvalStatus: 'APPROVED' | 'PENDING' | 'REJECTED';
        exceptionType: string | null;
        approvalRequestNote: string | null;
        approvalEvidencePhotoUrls: string[];
        manualWorkScheduleId: string | null;
        manualWorkScheduleName: string | null;
        approvalReviewedAt: Date | null;
        approvalReviewedById: string | null;
        approvalReviewNote: string | null;
        createdAt: Date;
        employee: {
          id: string;
          fullName: string;
          employeeNo: string;
          primaryBranchId: string | null;
          primaryBranch?: { id: string; name: string } | null;
          branchAssignments?: Array<{ branchId: string }>;
        };
        sessions: Array<{
          id: string;
          sequence: number;
          checkInAt: Date;
          checkOutAt: Date | null;
          checkInLocationId: string | null;
          checkOutLocationId: string | null;
        }>;
      };
      approvalUpdate: AttendanceApprovalUpdate;
      independentItems: NonNullable<AttendanceApprovalUpdate['items']>;
      isManualAttendance: boolean;
    }>,
    filters: {
      query?: WorkApprovalQueryDto;
      attendanceRequestTypes?: WorkApprovalRequestTypeDtoValue[];
      attendanceCategories?: WorkApprovalCategoryDtoValue[];
      branchIds?: string[];
    },
  ): Promise<
    Array<{
      item: UnifiedWorkApprovalItem;
      rawPhotoKeys: string[];
      attendanceIdForHistory: string;
    }>
  > {
    const locationIds = new Set<string>();
    const scheduleIds = new Set<string>();
    const extraBranchIds = new Set<string>();
    const reviewerIds = new Set<string>();

    for (const { record, approvalUpdate, independentItems } of qualified) {
      if (record.checkInLocationId) locationIds.add(record.checkInLocationId);
      if (record.checkOutLocationId) locationIds.add(record.checkOutLocationId);
      for (const s of record.sessions) {
        if (s.checkInLocationId) locationIds.add(s.checkInLocationId);
        if (s.checkOutLocationId) locationIds.add(s.checkOutLocationId);
      }
      if (approvalUpdate.branchLocationId) locationIds.add(approvalUpdate.branchLocationId);
      if (approvalUpdate.workScheduleId) scheduleIds.add(approvalUpdate.workScheduleId);
      if (record.manualWorkScheduleId) scheduleIds.add(record.manualWorkScheduleId);
      for (const bid of approvalUpdate.workScheduleBranchIds ?? []) {
        if (bid) extraBranchIds.add(bid);
      }
      for (const item of independentItems) {
        if (item.branchLocationId) locationIds.add(item.branchLocationId);
        if (item.workScheduleId) scheduleIds.add(item.workScheduleId);
        for (const bid of item.workScheduleBranchIds ?? []) {
          if (bid) extraBranchIds.add(bid);
        }
      }
      if (record.approvalReviewedById) reviewerIds.add(record.approvalReviewedById);
    }

    type LocationMeta = {
      id: string;
      name: string;
      branchId: string;
      branch: { id: string; name: string } | null;
    };
    type ScheduleMeta = {
      id: string;
      name: string;
      startTime: string;
      endTime: string;
      secondStartTime: string | null;
      secondEndTime: string | null;
    };
    type BranchMeta = { id: string; name: string };

    const [locations, schedules, extraBranches, reviewerNames] = await Promise.all([
      locationIds.size && typeof this.prisma.branchLocation?.findMany === 'function'
        ? this.prisma.branchLocation.findMany({
            where: { id: { in: [...locationIds] } },
            select: {
              id: true,
              name: true,
              branchId: true,
              branch: { select: { id: true, name: true } },
            },
          })
        : Promise.resolve<LocationMeta[]>([]),
      scheduleIds.size && typeof this.prisma.workSchedule?.findMany === 'function'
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
        : Promise.resolve<ScheduleMeta[]>([]),
      extraBranchIds.size && typeof this.prisma.branch?.findMany === 'function'
        ? this.prisma.branch.findMany({
            where: { id: { in: [...extraBranchIds] } },
            select: { id: true, name: true },
          })
        : Promise.resolve<BranchMeta[]>([]),
      this.resolveActorNames([...reviewerIds]),
    ]);

    const locationById = new Map<string, LocationMeta>(locations.map((l) => [l.id, l] as const));
    const scheduleById = new Map<string, ScheduleMeta>(schedules.map((s) => [s.id, s] as const));
    const branchById = new Map<string, BranchMeta>();
    for (const b of extraBranches) branchById.set(b.id, b);
    for (const l of locations) {
      if (l.branch) branchById.set(l.branch.id, l.branch);
    }

    const searchTerm = filters.query?.search?.trim().toLocaleLowerCase('vi-VN');
    const requestTypeFilter = filters.attendanceRequestTypes ?? [];
    const categoryFilter = filters.attendanceCategories ?? [];

    const results: Array<{
      item: UnifiedWorkApprovalItem;
      rawPhotoKeys: string[];
      attendanceIdForHistory: string;
    }> = [];

    for (const { record, approvalUpdate, independentItems, isManualAttendance } of qualified) {
      const firstItem = independentItems[0];
      const rawType =
        firstItem?.type ??
        record.exceptionType ??
        (isManualAttendance ? 'MANUAL_ATTENDANCE' : 'OTHER');
      const requestType: WorkApprovalRequestTypeDtoValue = (
        WORK_APPROVAL_REQUEST_TYPE_VALUES as readonly string[]
      ).includes(rawType)
        ? (rawType as WorkApprovalRequestTypeDtoValue)
        : 'OTHER';

      if (requestTypeFilter.length > 0) {
        const matchesType =
          requestTypeFilter.includes(requestType) ||
          (requestTypeFilter.includes('MANUAL_ATTENDANCE') && isManualAttendance);
        if (!matchesType) continue;
      }

      if (
        categoryFilter.length > 0 &&
        !categoryFilter.includes(workApprovalCategoryForType(requestType))
      ) {
        continue;
      }

      // Collect all branches associated with this attendance approval (for BRANCH scope & branchId filter)
      const associatedBranchIds = new Set<string>();
      if (record.employee.primaryBranchId) {
        associatedBranchIds.add(record.employee.primaryBranchId);
      }
      for (const a of record.employee.branchAssignments ?? []) {
        if (a.branchId) associatedBranchIds.add(a.branchId);
      }
      const addLocBranch = (locId?: string | null) => {
        if (!locId) return;
        const loc = locationById.get(locId);
        if (loc?.branchId) associatedBranchIds.add(loc.branchId);
      };
      addLocBranch(record.checkInLocationId);
      addLocBranch(record.checkOutLocationId);
      for (const s of record.sessions) {
        addLocBranch(s.checkInLocationId);
        addLocBranch(s.checkOutLocationId);
      }
      addLocBranch(approvalUpdate.branchLocationId);
      for (const item of independentItems) {
        addLocBranch(item.branchLocationId);
        for (const bid of item.workScheduleBranchIds ?? []) {
          if (bid) associatedBranchIds.add(bid);
        }
      }
      for (const bid of approvalUpdate.workScheduleBranchIds ?? []) {
        if (bid) associatedBranchIds.add(bid);
      }

      if (filters.branchIds) {
        if (
          !filters.branchIds.length ||
          !filters.branchIds.some((bid) => associatedBranchIds.has(bid))
        ) {
          continue;
        }
      }

      if (filters.query?.branchId && !associatedBranchIds.has(filters.query.branchId)) {
        continue;
      }

      const workScheduleId =
        firstItem?.workScheduleId ??
        approvalUpdate.workScheduleId ??
        record.manualWorkScheduleId ??
        null;
      const resolvedSchedule = workScheduleId ? (scheduleById.get(workScheduleId) ?? null) : null;

      const scheduleBranchIds =
        firstItem?.workScheduleBranchIds ?? approvalUpdate.workScheduleBranchIds ?? [];
      const preferredLocId =
        firstItem?.branchLocationId ??
        approvalUpdate.branchLocationId ??
        record.sessions[0]?.checkInLocationId ??
        record.checkInLocationId ??
        record.checkOutLocationId ??
        null;
      const preferredLoc = preferredLocId ? (locationById.get(preferredLocId) ?? null) : null;

      const primaryBranchId =
        scheduleBranchIds[0] ?? preferredLoc?.branchId ?? record.employee.primaryBranchId ?? null;
      const primaryBranch = primaryBranchId
        ? (branchById.get(primaryBranchId) ??
          (record.employee.primaryBranch?.id === primaryBranchId
            ? record.employee.primaryBranch
            : null))
        : null;

      const secondBranchId = scheduleBranchIds[1] ?? null;
      const secondBranch = secondBranchId ? (branchById.get(secondBranchId) ?? null) : null;

      const sessionViews = record.sessions.map((s) => {
        const names = [
          ...new Set(
            [
              s.checkInLocationId ? locationById.get(s.checkInLocationId)?.branch?.name : null,
              s.checkOutLocationId ? locationById.get(s.checkOutLocationId)?.branch?.name : null,
            ].filter((name): name is string => Boolean(name)),
          ),
        ];
        return {
          id: s.id,
          sequence: s.sequence,
          checkInAt: new Date(s.checkInAt).toISOString(),
          checkOutAt: s.checkOutAt ? new Date(s.checkOutAt).toISOString() : null,
          checkInLocationId: s.checkInLocationId ?? null,
          checkOutLocationId: s.checkOutLocationId ?? null,
          attendanceBranchName: names.join(', ') || null,
        };
      });

      const attendanceBranchName =
        [
          ...new Set(
            sessionViews
              .map((s) => s.attendanceBranchName)
              .filter((name): name is string => Boolean(name)),
          ),
        ].join(', ') ||
        primaryBranch?.name ||
        null;

      const reason =
        record.approvalRequestNote?.trim() || firstItem?.note?.trim() || record.exceptionType || '';

      if (searchTerm) {
        const haystack = [
          record.employee.fullName,
          record.employee.employeeNo,
          reason,
          record.approvalReviewNote,
          record.manualWorkScheduleName,
          resolvedSchedule?.name,
          requestType,
        ]
          .filter(Boolean)
          .join(' ')
          .toLocaleLowerCase('vi-VN');
        if (!haystack.includes(searchTerm)) continue;
      }

      const approvalDisplayStatus: UnifiedAttendanceApprovalMeta['approvalDisplayStatus'] =
        approvalUpdate.reviewState === 'NEEDS_MORE_INFO'
          ? 'NEEDS_MORE_INFO'
          : record.approvalStatus;
      const status = approvalDisplayStatus as UnifiedWorkApprovalStatus;
      const workDateStr = new Date(record.workDate).toISOString().slice(0, 10);

      const approvalItems: UnifiedAttendanceApprovalDetailItem[] =
        independentItems.length > 0
          ? independentItems.map((it) => ({
              type: it.type,
              decision: it.decision,
              note: it.note ?? null,
              proposedCheckIn: it.proposedCheckIn ?? null,
              proposedCheckOut: it.proposedCheckOut ?? null,
              proposedCheckIn2: it.proposedCheckIn2 ?? null,
              proposedCheckOut2: it.proposedCheckOut2 ?? null,
              workScheduleId: it.workScheduleId ?? null,
              workScheduleName: it.workScheduleName ?? null,
              workScheduleBranchIds: it.workScheduleBranchIds,
              branchLocationId: it.branchLocationId ?? null,
              targetEmployeeId: it.targetEmployeeId ?? null,
              overtimeMinutes: it.overtimeMinutes ?? null,
              overtimeApprovedMinutes: it.overtimeApprovedMinutes ?? null,
              manualScheduleTimes: it.manualScheduleTimes ?? null,
              missingPunchPenalty: it.missingPunchPenalty ?? null,
              fromCorrectionId: it.fromCorrectionId ?? null,
            }))
          : record.exceptionType
            ? [
                {
                  type: record.exceptionType,
                  decision:
                    record.approvalStatus === 'APPROVED'
                      ? 'APPROVED'
                      : record.approvalStatus === 'REJECTED'
                        ? 'REJECTED'
                        : 'PENDING',
                },
              ]
            : [];

      const approvalReasons = approvalItems.map((it) => it.type);
      const reviewedByName = record.approvalReviewedById
        ? (reviewerNames.get(record.approvalReviewedById) ?? null)
        : null;
      const rawPhotoKeys = record.approvalEvidencePhotoUrls ?? [];

      const targetEmployeeId =
        firstItem?.targetEmployeeId ?? approvalUpdate.targetEmployeeId ?? null;
      const appliesTo = approvalUpdate.appliesTo ?? null;
      const checkInIso = record.checkInAt ? new Date(record.checkInAt).toISOString() : null;
      const checkOutIso = record.checkOutAt ? new Date(record.checkOutAt).toISOString() : null;

      const attendanceApproval: UnifiedAttendanceApprovalMeta = {
        exceptionType: record.exceptionType ?? null,
        approvalStatus: record.approvalStatus,
        approvalDisplayStatus,
        approvalRequestNote: record.approvalRequestNote ?? null,
        approvalReviewNote: record.approvalReviewNote ?? null,
        approvalReasons,
        approvalItems,
        approvalEvidencePhotos: [],
        appliesTo,
        targetEmployeeId,
        isManualAttendance,
        checkInAt: checkInIso,
        checkOutAt: checkOutIso,
        manualWorkScheduleId: record.manualWorkScheduleId ?? null,
        manualWorkScheduleName: record.manualWorkScheduleName ?? resolvedSchedule?.name ?? null,
        manualScheduleTimes:
          firstItem?.manualScheduleTimes ?? approvalUpdate.manualScheduleTimes ?? null,
        attendanceBranchName,
        sessions: sessionViews,
      };

      const item: UnifiedWorkApprovalItem = {
        id: record.id,
        source: 'ATTENDANCE',
        requestType,
        status,
        employeeId: record.employeeId,
        employee: {
          id: record.employee.id,
          fullName: record.employee.fullName,
          employeeNo: record.employee.employeeNo,
          primaryBranchId: record.employee.primaryBranchId ?? null,
        },
        attendanceId: record.id,
        workDate: workDateStr,
        startDate: workDateStr,
        endDate: workDateStr,
        totalDays: 1,
        workScheduleId,
        workSchedule: resolvedSchedule,
        branchId: primaryBranchId,
        branch: primaryBranch,
        branchLocationId: preferredLoc?.id ?? null,
        branchLocation: preferredLoc
          ? {
              id: preferredLoc.id,
              name: preferredLoc.name,
              branchId: preferredLoc.branchId,
            }
          : null,
        secondBranchId,
        secondBranch,
        secondBranchLocationId: null,
        secondBranchLocation: null,
        leaveTypeId: null,
        leaveType: null,
        proposedCheckIn: firstItem?.proposedCheckIn ?? approvalUpdate.proposedCheckIn ?? checkInIso,
        proposedCheckOut:
          firstItem?.proposedCheckOut ?? approvalUpdate.proposedCheckOut ?? checkOutIso,
        proposedCheckIn2: firstItem?.proposedCheckIn2 ?? approvalUpdate.proposedCheckIn2 ?? null,
        proposedCheckOut2: firstItem?.proposedCheckOut2 ?? approvalUpdate.proposedCheckOut2 ?? null,
        overtimeMinutes: firstItem?.overtimeMinutes ?? approvalUpdate.overtimeMinutes ?? null,
        overtimeApprovedMinutes: firstItem?.overtimeApprovedMinutes ?? null,
        manualScheduleTimes:
          firstItem?.manualScheduleTimes ?? approvalUpdate.manualScheduleTimes ?? null,
        reason,
        reviewNote: record.approvalReviewNote ?? null,
        reviewedById: record.approvalReviewedById ?? null,
        reviewedBy:
          record.approvalReviewedById && reviewedByName
            ? { id: record.approvalReviewedById, fullName: reviewedByName }
            : null,
        reviewedAt: record.approvalReviewedAt
          ? new Date(record.approvalReviewedAt).toISOString()
          : null,
        evidencePhoto: null,
        evidencePhotos: [],
        hasEvidencePhoto: rawPhotoKeys.length > 0,
        documentUrl: null,
        history: [],
        exceptionType: record.exceptionType ?? null,
        appliesTo,
        targetEmployeeId,
        approvalItems,
        checkInAt: checkInIso,
        checkOutAt: checkOutIso,
        attendanceApproval,
        createdAt: new Date(record.createdAt).toISOString(),
        updatedAt: new Date(record.approvalReviewedAt ?? record.createdAt).toISOString(),
      };

      results.push({
        item,
        rawPhotoKeys,
        attendanceIdForHistory: record.id,
      });
    }

    return results;
  }

  async getUnifiedAttendanceApprovalById(
    id: string,
    scope?: { scopeEmployeeId?: string | null; branchIds?: string[] },
  ): Promise<UnifiedWorkApprovalItem> {
    const exc =
      typeof this.prisma.attendanceExceptionRequest?.findUnique === 'function'
        ? await this.prisma.attendanceExceptionRequest.findUnique({
            where: { id },
            include: {
              employee: {
                select: {
                  id: true,
                  fullName: true,
                  employeeNo: true,
                  primaryBranchId: true,
                  primaryBranch: { select: { id: true, name: true } },
                  branchAssignments: { select: { branchId: true } },
                },
              },
              attendance: {
                include: {
                  sessions: {
                    orderBy: { sequence: 'asc' },
                    select: {
                      id: true,
                      sequence: true,
                      checkInAt: true,
                      checkOutAt: true,
                      checkInLocationId: true,
                      checkOutLocationId: true,
                    },
                  },
                },
              },
            },
          })
        : null;

    if (exc) {
      if (scope?.scopeEmployeeId && exc.employeeId !== scope.scopeEmployeeId) {
        throw new ForbiddenException('Không có quyền xem phiếu chấm công của nhân viên khác');
      }
      const mappedApprovalStatus: 'APPROVED' | 'PENDING' | 'REJECTED' =
        exc.status === 'APPROVED' ? 'APPROVED' : exc.status === 'REJECTED' ? 'REJECTED' : 'PENDING';
      const excItem: NonNullable<AttendanceApprovalUpdate['items']>[number] = {
        type: exc.isManualAttendance ? 'MANUAL_ATTENDANCE' : exc.exceptionType,
        decision: mappedApprovalStatus,
        note: exc.reviewNote ?? undefined,
        proposedCheckIn: exc.proposedCheckIn?.toISOString(),
        proposedCheckOut: exc.proposedCheckOut?.toISOString(),
        proposedCheckIn2: exc.proposedCheckIn2?.toISOString(),
        proposedCheckOut2: exc.proposedCheckOut2?.toISOString(),
        workScheduleId: exc.workScheduleId ?? undefined,
        workScheduleName: exc.workScheduleName ?? undefined,
        workScheduleBranchIds: exc.workScheduleBranchIds?.length
          ? exc.workScheduleBranchIds
          : undefined,
        branchLocationId: exc.branchLocationId ?? undefined,
        targetEmployeeId: exc.targetEmployeeId ?? undefined,
        overtimeMinutes: exc.overtimeMinutes ?? undefined,
        overtimeApprovedMinutes: exc.overtimeApprovedMinutes ?? undefined,
        manualScheduleTimes:
          exc.manualScheduleTimes &&
          typeof exc.manualScheduleTimes === 'object' &&
          !Array.isArray(exc.manualScheduleTimes)
            ? (exc.manualScheduleTimes as unknown as AttendanceApprovalUpdate['manualScheduleTimes'])
            : undefined,
        missingPunchPenalty: exc.missingPunchPenalty ?? undefined,
      };
      const approvalUpdate: AttendanceApprovalUpdate = {
        ...(exc.payload && typeof exc.payload === 'object' && !Array.isArray(exc.payload)
          ? (exc.payload as unknown as AttendanceApprovalUpdate)
          : {}),
        ...(exc.status === 'NEEDS_MORE_INFO' ? { reviewState: 'NEEDS_MORE_INFO' as const } : {}),
        ...(exc.appliesTo === 'CHECK_IN' || exc.appliesTo === 'CHECK_OUT'
          ? { appliesTo: exc.appliesTo }
          : {}),
        items: [excItem],
      };
      const built = await this.buildAttendanceUnifiedEntries(
        [
          {
            record: {
              id: exc.id,
              employeeId: exc.employeeId,
              workDate: exc.workDate,
              checkInAt: exc.attendance?.checkInAt ?? null,
              checkOutAt: exc.attendance?.checkOutAt ?? null,
              checkInLocationId: exc.attendance?.checkInLocationId ?? exc.branchLocationId ?? null,
              checkOutLocationId: exc.attendance?.checkOutLocationId ?? null,
              approvalStatus: mappedApprovalStatus,
              exceptionType: exc.exceptionType,
              approvalRequestNote: exc.note,
              approvalEvidencePhotoUrls: exc.evidencePhotoUrls ?? [],
              manualWorkScheduleId: exc.workScheduleId,
              manualWorkScheduleName: exc.workScheduleName,
              approvalReviewedAt: exc.reviewedAt,
              approvalReviewedById: exc.reviewedById,
              approvalReviewNote: exc.reviewNote,
              createdAt: exc.createdAt,
              employee: exc.employee,
              sessions: exc.attendance?.sessions ?? [],
            },
            approvalUpdate,
            independentItems: [excItem],
            isManualAttendance: exc.isManualAttendance,
          },
        ],
        { branchIds: scope?.branchIds },
      );
      if (!built.length) {
        throw new ForbiddenException(
          'Không có quyền xem phiếu chấm công ngoài chi nhánh được phân quyền',
        );
      }
      const entry = built[0];
      const [presigned, historyMap, resolvedDay] = await Promise.all([
        entry.rawPhotoKeys.length && typeof this.storage?.presignedDownload === 'function'
          ? Promise.all(
              entry.rawPhotoKeys.map((key) =>
                /^https?:\/\//i.test(key)
                  ? Promise.resolve(key)
                  : this.storage.presignedDownload(key),
              ),
            )
          : Promise.resolve<string[]>([]),
        this.batchAttendanceApprovalHistories([exc.id]),
        this.getEffectiveResolver().resolveSingle(exc.employeeId, exc.workDate),
      ]);
      const item: UnifiedWorkApprovalItem = {
        ...entry.item,
        actual: resolvedDay.actual,
        effective: resolvedDay.effective,
        appliedSources: resolvedDay.appliedSources,
      };
      if (item.attendanceApproval) {
        item.attendanceApproval = {
          ...item.attendanceApproval,
          actual: resolvedDay.actual,
          effective: resolvedDay.effective,
          appliedSources: resolvedDay.appliedSources,
        };
      }
      if (entry.rawPhotoKeys.length > 0) {
        item.evidencePhoto = presigned[0] ?? null;
        item.evidencePhotos = presigned;
        item.hasEvidencePhoto = true;
        if (item.attendanceApproval) {
          item.attendanceApproval = {
            ...item.attendanceApproval,
            approvalEvidencePhotos: presigned,
          };
        }
      }
      item.history = historyMap.get(exc.id) ?? [];
      return item;
    }

    const record = await this.prisma.attendance.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            id: true,
            fullName: true,
            employeeNo: true,
            primaryBranchId: true,
            primaryBranch: { select: { id: true, name: true } },
            branchAssignments: { select: { branchId: true } },
          },
        },
        sessions: {
          orderBy: { sequence: 'asc' },
          select: {
            id: true,
            sequence: true,
            checkInAt: true,
            checkOutAt: true,
            checkInLocationId: true,
            checkOutLocationId: true,
          },
        },
      },
    });
    if (!record) {
      throw new NotFoundException('Không tìm thấy phiếu chấm công');
    }
    if (scope?.scopeEmployeeId && record.employeeId !== scope.scopeEmployeeId) {
      throw new ForbiddenException('Không có quyền xem phiếu chấm công của nhân viên khác');
    }

    const approvalUpdate =
      record.approvalUpdate &&
      typeof record.approvalUpdate === 'object' &&
      !Array.isArray(record.approvalUpdate)
        ? (record.approvalUpdate as unknown as AttendanceApprovalUpdate)
        : {};
    const independentItems = (
      Array.isArray(approvalUpdate.items) ? approvalUpdate.items : []
    ).filter((it) => !it.fromCorrectionId && it.source !== 'CORRECTION');
    const deviceInfo =
      record.deviceInfo &&
      typeof record.deviceInfo === 'object' &&
      !Array.isArray(record.deviceInfo)
        ? (record.deviceInfo as Record<string, unknown>)
        : {};
    const isManualAttendance = deviceInfo.manualAttendance === true;

    const built = await this.buildAttendanceUnifiedEntries(
      [
        {
          record,
          approvalUpdate,
          independentItems,
          isManualAttendance,
        },
      ],
      { branchIds: scope?.branchIds },
    );

    if (!built.length) {
      throw new ForbiddenException(
        'Không có quyền xem phiếu chấm công ngoài chi nhánh được phân quyền',
      );
    }

    const entry = built[0];
    const [presigned, historyMap, resolvedDay] = await Promise.all([
      entry.rawPhotoKeys.length && typeof this.storage?.presignedDownload === 'function'
        ? Promise.all(
            entry.rawPhotoKeys.map((key) =>
              /^https?:\/\//i.test(key)
                ? Promise.resolve(key)
                : this.storage.presignedDownload(key),
            ),
          )
        : Promise.resolve<string[]>([]),
      this.batchAttendanceApprovalHistories([record.id]),
      this.getEffectiveResolver().resolveSingle(record.employeeId, record.workDate),
    ]);

    const item: UnifiedWorkApprovalItem = {
      ...entry.item,
      actual: resolvedDay.actual,
      effective: resolvedDay.effective,
      appliedSources: resolvedDay.appliedSources,
    };
    if (item.attendanceApproval) {
      item.attendanceApproval = {
        ...item.attendanceApproval,
        actual: resolvedDay.actual,
        effective: resolvedDay.effective,
        appliedSources: resolvedDay.appliedSources,
      };
    }
    if (entry.rawPhotoKeys.length > 0) {
      item.evidencePhoto = presigned[0] ?? null;
      item.evidencePhotos = presigned;
      item.hasEvidencePhoto = true;
      if (item.attendanceApproval) {
        item.attendanceApproval = {
          ...item.attendanceApproval,
          approvalEvidencePhotos: presigned,
        };
      }
    }
    item.history = historyMap.get(record.id) ?? [];
    return item;
  }

  /** Manager/Admin edits a pending or needs-more-info correction request while preserving its status. */
  async updateCorrectionRequestByManager(
    id: string,
    dto: UpdateWorkApprovalRequestDto,
    ctx: AuditContext,
    branchScope?: { resolveBranchIds: (workDateIso: string) => Promise<string[]> },
  ) {
    const before = (await this.prisma.attendanceCorrectionRequest.findUnique({
      where: { id },
      include: CORRECTION_REQUEST_INCLUDE,
    })) as CorrectionRequestRaw | null;
    if (!before) {
      throw new NotFoundException('Không tìm thấy đơn xin duyệt công');
    }
    if (!['PENDING', 'NEEDS_MORE_INFO'].includes(before.status)) {
      throw new ConflictException(
        'Chỉ có thể chỉnh sửa đơn duyệt công đang ở trạng thái chờ duyệt hoặc cần bổ sung',
      );
    }

    const beforeRequestType: AttendanceCorrectionTypeDtoValue =
      (before.requestType as AttendanceCorrectionTypeDtoValue | undefined) ?? 'MISSED_PUNCH';
    let nextRequestType: AttendanceCorrectionTypeDtoValue = beforeRequestType;
    if (dto.requestType !== undefined) {
      if (!(ATTENDANCE_CORRECTION_TYPE_VALUES as readonly string[]).includes(dto.requestType)) {
        throw new BadRequestException('Loại đơn duyệt công không hợp lệ');
      }
      nextRequestType = dto.requestType as AttendanceCorrectionTypeDtoValue;
    }

    const timezone = await this.companyTimezone();
    const beforeWorkDateStr = before.workDate.toISOString().slice(0, 10);
    const nextWorkDate = dto.workDate
      ? workDateFromIsoDate(dto.workDate.slice(0, 10))
      : before.workDate;
    const nextWorkDateStr = nextWorkDate.toISOString().slice(0, 10);
    const workDateChanged = nextWorkDateStr !== beforeWorkDateStr;

    const nextWorkScheduleId =
      dto.workScheduleId !== undefined
        ? dto.workScheduleId || null
        : (before.workScheduleId ?? null);

    const nextBranchIdInput =
      dto.branchId !== undefined ? dto.branchId || null : (before.branchId ?? null);
    const nextBranchLocationIdInput =
      dto.branchLocationId !== undefined
        ? dto.branchLocationId || null
        : dto.branchId !== undefined && (dto.branchId || null) !== (before.branchId ?? null)
          ? null
          : (before.branchLocationId ?? null);

    const nextSecondBranchIdInput =
      dto.secondBranchId !== undefined
        ? dto.secondBranchId || null
        : (before.secondBranchId ?? null);
    const nextSecondBranchLocationIdInput =
      dto.secondBranchLocationId !== undefined
        ? dto.secondBranchLocationId || null
        : dto.secondBranchId !== undefined &&
            (dto.secondBranchId || null) !== (before.secondBranchId ?? null)
          ? null
          : (before.secondBranchLocationId ?? null);

    const resolveCorrectionDateTime = (
      input: string | null | undefined,
      existing: Date | null | undefined,
    ): Date | null => {
      if (input !== undefined) {
        if (!input) return null;
        const parsed = new Date(input);
        if (Number.isNaN(parsed.getTime())) {
          throw new BadRequestException('Định dạng thời gian không hợp lệ');
        }
        return parsed;
      }
      if (!existing) return null;
      return workDateChanged
        ? rebaseDateTimeToWorkDate(existing, nextWorkDateStr, timezone)
        : existing;
    };

    const nextProposedCheckIn = resolveCorrectionDateTime(
      dto.proposedCheckIn,
      before.proposedCheckIn,
    );
    const nextProposedCheckOut = resolveCorrectionDateTime(
      dto.proposedCheckOut,
      before.proposedCheckOut,
    );
    const nextProposedCheckIn2 = resolveCorrectionDateTime(
      dto.proposedCheckIn2,
      before.proposedCheckIn2,
    );
    const nextProposedCheckOut2 = resolveCorrectionDateTime(
      dto.proposedCheckOut2,
      before.proposedCheckOut2,
    );

    if (
      nextProposedCheckIn &&
      nextProposedCheckOut &&
      nextProposedCheckOut <= nextProposedCheckIn
    ) {
      throw new BadRequestException('Giờ ra ca 1 phải sau giờ vào ca 1');
    }
    if (
      nextProposedCheckIn2 &&
      nextProposedCheckOut2 &&
      nextProposedCheckOut2 <= nextProposedCheckIn2
    ) {
      throw new BadRequestException('Giờ ra ca 2 phải sau giờ vào ca 2');
    }

    const nextOvertimeMinutes =
      dto.overtimeMinutes !== undefined ? dto.overtimeMinutes : (before.overtimeMinutes ?? null);
    if (
      nextOvertimeMinutes !== null &&
      (!Number.isInteger(nextOvertimeMinutes) ||
        nextOvertimeMinutes < 0 ||
        nextOvertimeMinutes > 1440)
    ) {
      throw new BadRequestException('Số phút tăng ca không hợp lệ (0–1440)');
    }

    const nextReason = dto.reason !== undefined ? dto.reason.trim() : before.reason;
    if (nextReason.length < 5 || nextReason.length > 1000) {
      throw new BadRequestException('Lý do cần từ 5 đến 1000 ký tự');
    }

    const nextAttendanceId = workDateChanged
      ? ((
          await this.prisma.attendance.findUnique({
            where: {
              employeeId_workDate: {
                employeeId: before.employeeId,
                workDate: nextWorkDate,
              },
            },
            select: { id: true },
          })
        )?.id ?? null)
      : (before.attendanceId ?? null);

    const resolvedBranches = await this.validateCorrectionPayload({
      employeeId: before.employeeId,
      workDate: nextWorkDate,
      requestType: nextRequestType,
      workScheduleId: nextWorkScheduleId,
      branchId: nextBranchIdInput,
      branchLocationId: nextBranchLocationIdInput,
      secondBranchId: nextSecondBranchIdInput,
      secondBranchLocationId: nextSecondBranchLocationIdInput,
      proposedCheckIn: nextProposedCheckIn,
      proposedCheckOut: nextProposedCheckOut,
      proposedCheckIn2: nextProposedCheckIn2,
      proposedCheckOut2: nextProposedCheckOut2,
      overtimeMinutes: nextOvertimeMinutes,
      existingAttendanceId: nextAttendanceId,
    });

    if (branchScope) {
      const branchIdsOld = await branchScope.resolveBranchIds(beforeWorkDateStr);
      const matchesOldBranch = Boolean(
        (before.branchId && branchIdsOld.includes(before.branchId)) ||
          (before.secondBranchId && branchIdsOld.includes(before.secondBranchId)),
      );
      if (!matchesOldBranch) {
        await this.assertEmployeeInBranches(before.employeeId, branchIdsOld);
      }

      const branchIdsNew = workDateChanged
        ? await branchScope.resolveBranchIds(nextWorkDateStr)
        : branchIdsOld;
      if (workDateChanged) {
        const matchesNewTarget = Boolean(
          (resolvedBranches.branchId && branchIdsNew.includes(resolvedBranches.branchId)) ||
            (resolvedBranches.secondBranchId &&
              branchIdsNew.includes(resolvedBranches.secondBranchId)),
        );
        if (!matchesNewTarget) {
          await this.assertEmployeeInBranches(before.employeeId, branchIdsNew);
        }
      }

      if (
        (dto.branchId !== undefined || dto.branchLocationId !== undefined) &&
        resolvedBranches.branchId &&
        !branchIdsNew.includes(resolvedBranches.branchId)
      ) {
        throw new ForbiddenException('Không được chuyển đơn sang chi nhánh ngoài phạm vi quản lý');
      }
      if (
        (dto.secondBranchId !== undefined || dto.secondBranchLocationId !== undefined) &&
        resolvedBranches.secondBranchId &&
        !branchIdsNew.includes(resolvedBranches.secondBranchId)
      ) {
        throw new ForbiddenException('Không được chuyển đơn sang chi nhánh ngoài phạm vi quản lý');
      }
    }

    await this.assertWorkDateIsEditable(before.workDate);
    await this.assertPayslipEditableForDate(before.workDate, [before.employeeId], timezone);
    if (workDateChanged) {
      await this.assertWorkDateIsEditable(nextWorkDate);
      await this.assertPayslipEditableForDate(nextWorkDate, [before.employeeId], timezone);
    }

    if (workDateChanged || nextRequestType !== beforeRequestType) {
      const duplicate = await this.prisma.attendanceCorrectionRequest.findFirst({
        where: {
          employeeId: before.employeeId,
          workDate: nextWorkDate,
          requestType: nextRequestType,
          status: { in: ['PENDING', 'NEEDS_MORE_INFO'] },
          id: { not: id },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException(
          'Nhân viên đã có đơn duyệt công cùng loại đang chờ duyệt cho ngày này',
        );
      }
    }

    const [nextSchedule, nextBranches] = await Promise.all([
      nextWorkScheduleId
        ? this.prisma.workSchedule.findUnique({
            where: { id: nextWorkScheduleId },
            select: { id: true, name: true },
          })
        : Promise.resolve(null),
      [resolvedBranches.branchId, resolvedBranches.secondBranchId].filter(Boolean).length
        ? this.prisma.branch.findMany({
            where: {
              id: {
                in: [resolvedBranches.branchId, resolvedBranches.secondBranchId].filter(
                  (v): v is string => Boolean(v),
                ),
              },
            },
            select: { id: true, name: true },
          })
        : Promise.resolve<Array<{ id: string; name: string }>>([]),
    ]);
    const branchNameMap = new Map<string, string>(nextBranches.map((b) => [b.id, b.name] as const));

    const changes: WorkApprovalHistoryChange[] = [];
    if (nextRequestType !== beforeRequestType) {
      changes.push({
        field: 'requestType',
        label: 'Loại đơn',
        before: CORRECTION_TYPE_VI_LABEL[beforeRequestType] ?? beforeRequestType,
        after: CORRECTION_TYPE_VI_LABEL[nextRequestType] ?? nextRequestType,
      });
    }
    if (workDateChanged) {
      changes.push({
        field: 'workDate',
        label: 'Ngày làm việc',
        before: formatVnDateIso(beforeWorkDateStr),
        after: formatVnDateIso(nextWorkDateStr),
      });
    }
    const prevScheduleId = before.workScheduleId ?? null;
    if (nextWorkScheduleId !== prevScheduleId) {
      changes.push({
        field: 'workScheduleId',
        label: 'Ca làm',
        before: before.workSchedule?.name ?? null,
        after: nextSchedule?.name ?? null,
      });
    }
    if ((resolvedBranches.branchId ?? null) !== (before.branchId ?? null)) {
      changes.push({
        field: 'branchId',
        label:
          resolvedBranches.secondBranchId || before.secondBranchId ? 'Chi nhánh ca 1' : 'Chi nhánh',
        before: before.branch?.name ?? null,
        after: resolvedBranches.branchId
          ? (branchNameMap.get(resolvedBranches.branchId) ?? resolvedBranches.branchId)
          : null,
      });
    }
    if ((resolvedBranches.secondBranchId ?? null) !== (before.secondBranchId ?? null)) {
      changes.push({
        field: 'secondBranchId',
        label: 'Chi nhánh ca 2',
        before: before.secondBranch?.name ?? null,
        after: resolvedBranches.secondBranchId
          ? (branchNameMap.get(resolvedBranches.secondBranchId) ?? resolvedBranches.secondBranchId)
          : null,
      });
    }

    const prevIn1 = formatTimeInTz(before.proposedCheckIn, timezone);
    const prevOut1 = formatTimeInTz(before.proposedCheckOut, timezone);
    const nextIn1 = formatTimeInTz(nextProposedCheckIn, timezone);
    const nextOut1 = formatTimeInTz(nextProposedCheckOut, timezone);
    if (prevIn1 !== nextIn1 || prevOut1 !== nextOut1) {
      changes.push({
        field: 'shift1',
        label: 'Ca 1',
        before: formatShiftRangeText(prevIn1, prevOut1),
        after: formatShiftRangeText(nextIn1, nextOut1),
      });
    }

    const prevIn2 = formatTimeInTz(before.proposedCheckIn2, timezone);
    const prevOut2 = formatTimeInTz(before.proposedCheckOut2, timezone);
    const nextIn2 = formatTimeInTz(nextProposedCheckIn2, timezone);
    const nextOut2 = formatTimeInTz(nextProposedCheckOut2, timezone);
    if (prevIn2 !== nextIn2 || prevOut2 !== nextOut2) {
      changes.push({
        field: 'shift2',
        label: 'Ca 2',
        before: formatShiftRangeText(prevIn2, prevOut2),
        after: formatShiftRangeText(nextIn2, nextOut2),
      });
    }

    const prevOt = before.overtimeMinutes ?? null;
    if (nextOvertimeMinutes !== prevOt) {
      changes.push({
        field: 'overtimeMinutes',
        label: 'Tăng ca',
        before: prevOt !== null ? `${prevOt} phút` : null,
        after: nextOvertimeMinutes !== null ? `${nextOvertimeMinutes} phút` : null,
      });
    }
    if (nextReason !== before.reason) {
      changes.push({
        field: 'reason',
        label: 'Lý do',
        before: before.reason || null,
        after: nextReason || null,
      });
    }

    const editNote = dto.editNote?.trim() || null;
    if (changes.length === 0 && !editNote) {
      throw new BadRequestException('Chưa có thông tin nào thay đổi');
    }

    const updatedRaw = await this.prisma.$transaction(
      async (tx) => {
        const current = await tx.attendanceCorrectionRequest.findUnique({
          where: { id },
          select: { status: true },
        });
        if (!current || !['PENDING', 'NEEDS_MORE_INFO'].includes(current.status)) {
          throw new ConflictException('Trạng thái đơn duyệt công đã thay đổi; vui lòng tải lại');
        }
        await tx.attendanceCorrectionRequest.update({
          where: { id },
          data: {
            requestType: nextRequestType,
            workDate: nextWorkDate,
            attendanceId: nextAttendanceId,
            workScheduleId: nextWorkScheduleId,
            branchId: resolvedBranches.branchId,
            branchLocationId: resolvedBranches.branchLocationId,
            secondBranchId: resolvedBranches.secondBranchId,
            secondBranchLocationId: resolvedBranches.secondBranchLocationId,
            proposedCheckIn: nextProposedCheckIn,
            proposedCheckOut: nextProposedCheckOut,
            proposedCheckIn2: nextProposedCheckIn2,
            proposedCheckOut2: nextProposedCheckOut2,
            overtimeMinutes: nextOvertimeMinutes,
            reason: nextReason,
          },
        });
        await tx.attendanceCorrectionHistory.create({
          data: {
            requestId: id,
            action: 'UPDATED',
            actorId: ctx.actorId,
            note: editNote,
            snapshot: {
              editedByManager: true,
              editNote,
              changes,
              previousStatus: before.status,
              status: before.status,
              requestType: nextRequestType,
              workDate: nextWorkDateStr,
              attendanceId: nextAttendanceId,
              workScheduleId: nextWorkScheduleId,
              branchId: resolvedBranches.branchId,
              secondBranchId: resolvedBranches.secondBranchId,
              proposedCheckIn: nextProposedCheckIn?.toISOString() ?? null,
              proposedCheckOut: nextProposedCheckOut?.toISOString() ?? null,
              proposedCheckIn2: nextProposedCheckIn2?.toISOString() ?? null,
              proposedCheckOut2: nextProposedCheckOut2?.toISOString() ?? null,
              overtimeMinutes: nextOvertimeMinutes,
            } as unknown as Prisma.InputJsonValue,
          },
        });
        return tx.attendanceCorrectionRequest.findUniqueOrThrow({
          where: { id },
          include: CORRECTION_REQUEST_INCLUDE,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    await this.audit.record({
      action: 'UPDATE',
      entity: 'AttendanceCorrectionRequest',
      entityId: id,
      before: {
        status: before.status,
        workDate: beforeWorkDateStr,
        requestType: beforeRequestType,
      },
      after: {
        status: before.status,
        workDate: nextWorkDateStr,
        requestType: nextRequestType,
        editedByManager: true,
        editNote,
        changes,
      },
      ctx,
    });

    const hydrated = await this.hydrateCorrectionRequest(updatedRaw as CorrectionRequestRaw);
    return {
      item: this.toUnifiedWorkApprovalFromCorrection(hydrated),
      previousId: null as string | null,
      changes,
      editNote,
    };
  }

  /** Manager/Admin edits a pending or needs-more-info attendance approval request (including moving workDate safely). */
  async updateAttendanceApprovalByManager(
    id: string,
    dto: UpdateWorkApprovalRequestDto,
    ctx: AuditContext,
    branchScope?: { resolveBranchIds: (workDateIso: string) => Promise<string[]> },
  ) {
    const existingException =
      typeof this.prisma.attendanceExceptionRequest?.findUnique === 'function'
        ? await this.prisma.attendanceExceptionRequest.findUnique({
            where: { id },
            include: {
              employee: {
                select: {
                  id: true,
                  fullName: true,
                  employeeNo: true,
                  primaryBranchId: true,
                  primaryBranch: { select: { id: true, name: true } },
                  branchAssignments: { select: { branchId: true } },
                },
              },
            },
          })
        : null;

    if (existingException) {
      if (!['PENDING', 'NEEDS_MORE_INFO'].includes(existingException.status)) {
        throw new ConflictException(
          'Chỉ có thể chỉnh sửa phiếu chấm công đang ở trạng thái chờ duyệt hoặc cần bổ sung',
        );
      }
      const beforeWorkDateStr = existingException.workDate.toISOString().slice(0, 10);
      const nextWorkDate = dto.workDate
        ? workDateFromIsoDate(dto.workDate.slice(0, 10))
        : existingException.workDate;
      const nextWorkDateStr = nextWorkDate.toISOString().slice(0, 10);
      if (branchScope) {
        const allowed = await branchScope.resolveBranchIds(beforeWorkDateStr);
        await this.assertEmployeeInBranches(existingException.employeeId, allowed);
        if (nextWorkDateStr !== beforeWorkDateStr) {
          const nextAllowed = await branchScope.resolveBranchIds(nextWorkDateStr);
          await this.assertEmployeeInBranches(existingException.employeeId, nextAllowed);
        }
      }
      await this.assertWorkDateIsEditable(existingException.workDate);
      if (nextWorkDateStr !== beforeWorkDateStr) {
        await this.assertWorkDateIsEditable(nextWorkDate);
      }
      await this.assertPayslipEditableForDate(existingException.workDate, [
        existingException.employeeId,
      ]);
      const nextType = dto.exceptionType ?? dto.requestType ?? existingException.exceptionType;
      if (
        !(MANAGER_EDIT_ATTENDANCE_EXCEPTION_TYPE_VALUES as readonly string[]).includes(nextType)
      ) {
        throw new BadRequestException('Loại phiếu chấm công không hợp lệ');
      }
      const nextReason = dto.reason !== undefined ? dto.reason.trim() : existingException.note;
      if (nextReason.length < 3 || nextReason.length > 1000) {
        throw new BadRequestException('Lý do cần từ 3 đến 1000 ký tự');
      }
      const nextWorkScheduleId =
        dto.workScheduleId !== undefined
          ? dto.workScheduleId || null
          : existingException.workScheduleId;
      let nextScheduleName = existingException.workScheduleName;
      if (nextWorkScheduleId && nextWorkScheduleId !== existingException.workScheduleId) {
        const ws = await this.prisma.workSchedule.findUnique({
          where: { id: nextWorkScheduleId },
          select: { id: true, name: true },
        });
        if (!ws) throw new NotFoundException('Không tìm thấy ca làm việc đã chọn');
        nextScheduleName = ws.name;
      } else if (!nextWorkScheduleId) {
        nextScheduleName = dto.manualScheduleTimes ? 'Thủ công' : null;
      }
      const nextBranchLocationId =
        dto.branchLocationId !== undefined
          ? dto.branchLocationId || null
          : existingException.branchLocationId;
      const nextTargetEmployeeId =
        dto.targetEmployeeId !== undefined
          ? dto.targetEmployeeId || null
          : existingException.targetEmployeeId;
      const nextProposedCheckIn =
        dto.proposedCheckIn !== undefined
          ? dto.proposedCheckIn
            ? new Date(dto.proposedCheckIn)
            : null
          : existingException.proposedCheckIn;
      const nextProposedCheckOut =
        dto.proposedCheckOut !== undefined
          ? dto.proposedCheckOut
            ? new Date(dto.proposedCheckOut)
            : null
          : existingException.proposedCheckOut;
      const nextProposedCheckIn2 =
        dto.proposedCheckIn2 !== undefined
          ? dto.proposedCheckIn2
            ? new Date(dto.proposedCheckIn2)
            : null
          : existingException.proposedCheckIn2;
      const nextProposedCheckOut2 =
        dto.proposedCheckOut2 !== undefined
          ? dto.proposedCheckOut2
            ? new Date(dto.proposedCheckOut2)
            : null
          : existingException.proposedCheckOut2;
      const nextOvertimeMinutes =
        dto.overtimeMinutes !== undefined ? dto.overtimeMinutes : existingException.overtimeMinutes;
      const nextManualTimes =
        dto.manualScheduleTimes !== undefined
          ? dto.manualScheduleTimes
            ? this.normalizeManualScheduleTimes(dto.manualScheduleTimes)
            : null
          : existingException.manualScheduleTimes;
      const editNote = dto.editNote?.trim() || null;
      const changes: WorkApprovalHistoryChange[] = [];
      if (nextWorkDateStr !== beforeWorkDateStr) {
        changes.push({
          field: 'workDate',
          label: 'Ngày làm việc',
          before: beforeWorkDateStr,
          after: nextWorkDateStr,
        });
      }
      if (nextType !== existingException.exceptionType) {
        changes.push({
          field: 'exceptionType',
          label: 'Loại phiếu',
          before: existingException.exceptionType,
          after: nextType,
        });
      }
      if (nextReason !== existingException.note) {
        changes.push({
          field: 'reason',
          label: 'Lý do',
          before: existingException.note,
          after: nextReason,
        });
      }
      await this.prisma.attendanceExceptionRequest.update({
        where: { id: existingException.id },
        data: {
          workDate: nextWorkDate,
          exceptionType: nextType,
          note: nextReason,
          workScheduleId: nextWorkScheduleId,
          workScheduleName: nextScheduleName,
          branchLocationId: nextBranchLocationId,
          targetEmployeeId: nextTargetEmployeeId,
          proposedCheckIn: nextProposedCheckIn,
          proposedCheckOut: nextProposedCheckOut,
          proposedCheckIn2: nextProposedCheckIn2,
          proposedCheckOut2: nextProposedCheckOut2,
          overtimeMinutes: nextOvertimeMinutes,
          manualScheduleTimes: nextManualTimes
            ? (nextManualTimes as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
        },
      });
      await this.audit.record({
        action: 'UPDATE',
        entity: 'AttendanceApprovalRequest',
        entityId: existingException.id,
        after: {
          operation: 'MANAGER_EDIT',
          editedByManager: true,
          editNote,
          note: editNote,
          changes,
        },
        ctx,
      });
      const item = await this.getUnifiedAttendanceApprovalById(existingException.id);
      return {
        item,
        previousId: null,
        changes,
        editNote,
      };
    }

    const before = await this.prisma.attendance.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            id: true,
            fullName: true,
            employeeNo: true,
            primaryBranchId: true,
            primaryBranch: { select: { id: true, name: true } },
            branchAssignments: { select: { branchId: true } },
          },
        },
        sessions: { orderBy: { sequence: 'asc' } },
      },
    });
    if (!before) {
      throw new NotFoundException('Không tìm thấy phiếu chấm công');
    }

    const beforeApprovalUpdate = (before.approvalUpdate &&
    typeof before.approvalUpdate === 'object' &&
    !Array.isArray(before.approvalUpdate)
      ? before.approvalUpdate
      : {}) as unknown as AttendanceApprovalUpdate;
    const rawItems = Array.isArray(beforeApprovalUpdate.items) ? beforeApprovalUpdate.items : [];
    const shadowItems = rawItems.filter((it) =>
      Boolean(it.fromCorrectionId || it.source === 'CORRECTION'),
    );
    const independentItems = rawItems.filter(
      (it) => !it.fromCorrectionId && it.source !== 'CORRECTION',
    );
    const deviceInfo =
      before.deviceInfo &&
      typeof before.deviceInfo === 'object' &&
      !Array.isArray(before.deviceInfo)
        ? (before.deviceInfo as Record<string, unknown>)
        : {};
    const isManualAttendance = deviceInfo.manualAttendance === true;

    const hasIndependentApproval = Boolean(
      before.exceptionType ||
        before.approvalRequestNote?.trim() ||
        before.approvalStatus !== 'APPROVED' ||
        beforeApprovalUpdate.reviewState === 'NEEDS_MORE_INFO' ||
        independentItems.length > 0,
    );
    if (!hasIndependentApproval) {
      throw new BadRequestException('Bản ghi chấm công này không có phiếu xin duyệt');
    }
    if (before.approvalStatus !== 'PENDING') {
      throw new ConflictException(
        'Chỉ có thể chỉnh sửa phiếu chấm công đang ở trạng thái chờ duyệt hoặc cần bổ sung',
      );
    }

    const timezone = await this.companyTimezone();
    const beforeWorkDateStr = before.workDate.toISOString().slice(0, 10);
    const nextWorkDate = dto.workDate
      ? workDateFromIsoDate(dto.workDate.slice(0, 10))
      : before.workDate;
    const nextWorkDateStr = nextWorkDate.toISOString().slice(0, 10);
    const workDateChanged = nextWorkDateStr !== beforeWorkDateStr;

    const prevItem = independentItems[0];
    const prevType =
      prevItem?.type ??
      before.exceptionType ??
      (isManualAttendance ? 'MANUAL_ATTENDANCE' : 'OTHER');
    const requestedType = dto.exceptionType ?? dto.requestType;
    const nextType = requestedType ?? prevType;
    if (!(MANAGER_EDIT_ATTENDANCE_EXCEPTION_TYPE_VALUES as readonly string[]).includes(nextType)) {
      throw new BadRequestException('Loại phiếu chấm công không hợp lệ');
    }

    const prevWorkScheduleId =
      prevItem?.workScheduleId ??
      beforeApprovalUpdate.workScheduleId ??
      before.manualWorkScheduleId ??
      null;
    const nextWorkScheduleId =
      dto.workScheduleId !== undefined ? dto.workScheduleId || null : prevWorkScheduleId;

    let nextSchedule: { id: string; name: string } | null = null;
    if (nextWorkScheduleId) {
      nextSchedule = await this.prisma.workSchedule.findUnique({
        where: { id: nextWorkScheduleId },
        select: { id: true, name: true },
      });
      if (!nextSchedule) {
        throw new NotFoundException('Không tìm thấy ca làm việc đã chọn');
      }
    }
    const prevSchedule =
      prevWorkScheduleId && prevWorkScheduleId !== nextWorkScheduleId
        ? await this.prisma.workSchedule.findUnique({
            where: { id: prevWorkScheduleId },
            select: { id: true, name: true },
          })
        : null;
    const prevScheduleName =
      prevItem?.workScheduleName ?? prevSchedule?.name ?? before.manualWorkScheduleName ?? null;

    const prevBranchIds = (
      prevItem?.workScheduleBranchIds ??
      beforeApprovalUpdate.workScheduleBranchIds ??
      []
    ).filter(Boolean);
    const explicitBranchesProvided =
      dto.workScheduleBranchIds !== undefined ||
      dto.branchIds !== undefined ||
      dto.branchId !== undefined ||
      dto.secondBranchId !== undefined;
    let nextWorkScheduleBranchIds: string[];
    if (dto.workScheduleBranchIds !== undefined) {
      nextWorkScheduleBranchIds = (dto.workScheduleBranchIds ?? []).filter(Boolean);
    } else if (dto.branchIds !== undefined) {
      nextWorkScheduleBranchIds = (dto.branchIds ?? []).filter(Boolean);
    } else if (dto.branchId !== undefined || dto.secondBranchId !== undefined) {
      const b1 = dto.branchId !== undefined ? dto.branchId || null : (prevBranchIds[0] ?? null);
      const b2 =
        dto.secondBranchId !== undefined ? dto.secondBranchId || null : (prevBranchIds[1] ?? null);
      nextWorkScheduleBranchIds = [b1, b2].filter((v): v is string => Boolean(v));
    } else {
      nextWorkScheduleBranchIds = prevBranchIds;
    }

    const prevBranchLocationId =
      prevItem?.branchLocationId ?? beforeApprovalUpdate.branchLocationId ?? null;
    const nextBranchLocationId =
      dto.branchLocationId !== undefined ? dto.branchLocationId || null : prevBranchLocationId;

    let nextBranchLocation: {
      id: string;
      branchId: string;
      branch: { id: string; name: string };
    } | null = null;
    if (nextBranchLocationId) {
      nextBranchLocation = await this.prisma.branchLocation.findFirst({
        where: {
          id: nextBranchLocationId,
          isActive: true,
          branch: { isActive: true },
        },
        select: {
          id: true,
          branchId: true,
          branch: { select: { id: true, name: true } },
        },
      });
      if (!nextBranchLocation) {
        throw new BadRequestException('Điểm chấm công không tồn tại hoặc đã ngừng hoạt động');
      }
    }
    const prevBranchLocation =
      prevBranchLocationId && prevBranchLocationId !== nextBranchLocationId
        ? await this.prisma.branchLocation.findUnique({
            where: { id: prevBranchLocationId },
            select: {
              id: true,
              branchId: true,
              branch: { select: { id: true, name: true } },
            },
          })
        : prevBranchLocationId === nextBranchLocationId
          ? nextBranchLocation
          : null;

    if (nextWorkScheduleBranchIds.length) {
      const uniqueBranchIds = [...new Set(nextWorkScheduleBranchIds)];
      const activeBranches = await this.prisma.branch.findMany({
        where: { id: { in: uniqueBranchIds }, isActive: true },
        select: { id: true, name: true },
      });
      if (activeBranches.length !== uniqueBranchIds.length) {
        throw new BadRequestException('Chi nhánh đã chọn không tồn tại hoặc đã ngừng hoạt động');
      }
    }

    const prevTargetEmployeeId =
      prevItem?.targetEmployeeId ?? beforeApprovalUpdate.targetEmployeeId ?? null;
    const nextTargetEmployeeId =
      dto.targetEmployeeId !== undefined ? dto.targetEmployeeId || null : prevTargetEmployeeId;
    let nextTargetEmployeeName: string | null = null;
    if (nextTargetEmployeeId) {
      const targetEmp = await this.prisma.employee.findFirst({
        where: { id: nextTargetEmployeeId, deletedAt: null },
        select: { id: true, fullName: true },
      });
      if (!targetEmp) {
        throw new BadRequestException('Không tìm thấy nhân viên được gắn lượt chấm');
      }
      nextTargetEmployeeName = targetEmp.fullName;
    }

    const resolveAttDateTime = (
      input: string | null | undefined,
      existingIso: string | null | undefined,
    ): Date | null => {
      if (input !== undefined) {
        if (!input) return null;
        const parsed = new Date(input);
        if (Number.isNaN(parsed.getTime())) {
          throw new BadRequestException('Định dạng thời gian không hợp lệ');
        }
        return parsed;
      }
      if (!existingIso) return null;
      const existingDate = new Date(existingIso);
      if (Number.isNaN(existingDate.getTime())) return null;
      return workDateChanged
        ? rebaseDateTimeToWorkDate(existingDate, nextWorkDateStr, timezone)
        : existingDate;
    };

    const prevManualScheduleTimes =
      prevItem?.manualScheduleTimes ?? beforeApprovalUpdate.manualScheduleTimes ?? null;
    const nextManualScheduleTimes =
      dto.manualScheduleTimes !== undefined
        ? dto.manualScheduleTimes
          ? this.normalizeManualScheduleTimes(dto.manualScheduleTimes)
          : null
        : nextType === 'OVERTIME' ||
            (nextType === 'WRONG_SCHEDULE' && !dto.workScheduleId && !prevWorkScheduleId)
          ? prevManualScheduleTimes
          : null;

    let effectiveNextWorkScheduleId = nextWorkScheduleId;
    let effectiveNextSchedule = nextSchedule;
    if (nextType === 'WRONG_SCHEDULE' && nextManualScheduleTimes !== null) {
      effectiveNextWorkScheduleId = null;
      effectiveNextSchedule = null;
    }

    const allowNextInOutPunches = isInOutPunchProposableType(nextType);
    if (!allowNextInOutPunches) {
      if (nextType === 'LATE_ARRIVAL') {
        if (dto.proposedCheckOut || dto.proposedCheckIn2 || dto.proposedCheckOut2) {
          throw new BadRequestException('Đơn xin đi muộn không được đề xuất sửa giờ chấm In/Out');
        }
      } else if (
        dto.proposedCheckIn ||
        dto.proposedCheckOut ||
        dto.proposedCheckIn2 ||
        dto.proposedCheckOut2
      ) {
        throw new BadRequestException(
          'Chỉ đơn quên chấm, bù công hoặc lỗi ứng dụng mới được đề xuất giờ In/Out',
        );
      }
    }

    const prevIn1Raw = prevItem?.proposedCheckIn ?? beforeApprovalUpdate.proposedCheckIn ?? null;
    const prevOut1Raw = prevItem?.proposedCheckOut ?? beforeApprovalUpdate.proposedCheckOut ?? null;
    const prevIn2Raw = prevItem?.proposedCheckIn2 ?? beforeApprovalUpdate.proposedCheckIn2 ?? null;
    const prevOut2Raw =
      prevItem?.proposedCheckOut2 ?? beforeApprovalUpdate.proposedCheckOut2 ?? null;

    const nextProposedCheckIn = allowNextInOutPunches
      ? resolveAttDateTime(dto.proposedCheckIn, prevIn1Raw)
      : nextType === 'LATE_ARRIVAL'
        ? resolveAttDateTime(dto.proposedCheckIn, prevType === 'LATE_ARRIVAL' ? prevIn1Raw : null)
        : null;
    const nextProposedCheckOut = allowNextInOutPunches
      ? resolveAttDateTime(dto.proposedCheckOut, prevOut1Raw)
      : null;
    const nextProposedCheckIn2 = allowNextInOutPunches
      ? resolveAttDateTime(dto.proposedCheckIn2, prevIn2Raw)
      : null;
    const nextProposedCheckOut2 = allowNextInOutPunches
      ? resolveAttDateTime(dto.proposedCheckOut2, prevOut2Raw)
      : null;

    if (
      nextProposedCheckIn &&
      nextProposedCheckOut &&
      nextProposedCheckOut <= nextProposedCheckIn
    ) {
      throw new BadRequestException('Giờ ra ca 1 phải sau giờ vào ca 1');
    }
    if (
      nextProposedCheckIn2 &&
      nextProposedCheckOut2 &&
      nextProposedCheckOut2 <= nextProposedCheckIn2
    ) {
      throw new BadRequestException('Giờ ra ca 2 phải sau giờ vào ca 2');
    }

    const prevOvertimeMinutes =
      prevItem?.overtimeMinutes ?? beforeApprovalUpdate.overtimeMinutes ?? null;
    const nextOvertimeMinutes =
      nextManualScheduleTimes !== null
        ? null
        : dto.overtimeMinutes !== undefined
          ? dto.overtimeMinutes
          : prevOvertimeMinutes;
    if (
      nextManualScheduleTimes === null &&
      nextOvertimeMinutes !== null &&
      (!Number.isInteger(nextOvertimeMinutes) ||
        nextOvertimeMinutes < (nextType === 'OVERTIME' ? 1 : 0) ||
        nextOvertimeMinutes > 1440)
    ) {
      throw new BadRequestException('Số phút tăng ca không hợp lệ');
    }

    const rawReason = dto.reason !== undefined ? dto.reason : dto.note;
    const nextReason =
      rawReason !== undefined ? rawReason.trim() : (before.approvalRequestNote ?? '');
    if (nextReason.length < 5 || nextReason.length > 1000) {
      throw new BadRequestException('Nội dung giải trình cần từ 5 đến 1000 ký tự');
    }

    if (branchScope) {
      const branchIdsOld = await branchScope.resolveBranchIds(beforeWorkDateStr);
      const oldAssociated = new Set<string>([
        ...prevBranchIds,
        ...(prevBranchLocation?.branchId ? [prevBranchLocation.branchId] : []),
      ]);
      const matchesOldBranch = [...oldAssociated].some((bid) => branchIdsOld.includes(bid));
      if (!matchesOldBranch) {
        await this.assertEmployeeInBranches(before.employeeId, branchIdsOld);
      }

      const branchIdsNew = workDateChanged
        ? await branchScope.resolveBranchIds(nextWorkDateStr)
        : branchIdsOld;
      if (workDateChanged) {
        const newAssociated = new Set<string>([
          ...nextWorkScheduleBranchIds,
          ...(nextBranchLocation?.branchId ? [nextBranchLocation.branchId] : []),
        ]);
        const matchesNewTarget = [...newAssociated].some((bid) => branchIdsNew.includes(bid));
        if (!matchesNewTarget) {
          await this.assertEmployeeInBranches(before.employeeId, branchIdsNew);
        }
      }

      if (
        explicitBranchesProvided &&
        nextWorkScheduleBranchIds.some((bid) => !branchIdsNew.includes(bid))
      ) {
        throw new ForbiddenException(
          'Không được chuyển phiếu sang chi nhánh ngoài phạm vi quản lý',
        );
      }
      if (
        dto.branchLocationId !== undefined &&
        nextBranchLocation &&
        !branchIdsNew.includes(nextBranchLocation.branchId)
      ) {
        throw new ForbiddenException(
          'Không được chuyển phiếu sang điểm chấm công ngoài chi nhánh được phân quyền',
        );
      }
      if (dto.targetEmployeeId !== undefined && nextTargetEmployeeId) {
        await this.assertEmployeeInBranches(nextTargetEmployeeId, branchIdsNew);
      }
    }

    await this.assertWorkDateIsEditable(before.workDate);
    await this.assertPayslipEditableForDate(before.workDate, [before.employeeId], timezone);
    if (workDateChanged) {
      await this.assertWorkDateIsEditable(nextWorkDate);
      await this.assertPayslipEditableForDate(nextWorkDate, [before.employeeId], timezone);
    }

    // Resolve branch names for clean diff labels
    const allBranchIdsForLabel = [...new Set([...prevBranchIds, ...nextWorkScheduleBranchIds])];
    const branchLabelRows = allBranchIdsForLabel.length
      ? await this.prisma.branch.findMany({
          where: { id: { in: allBranchIdsForLabel } },
          select: { id: true, name: true },
        })
      : [];
    const branchNameById = new Map(branchLabelRows.map((b) => [b.id, b.name]));
    const formatBranchSummary = (
      branchIds: string[],
      locBranchName?: string | null,
    ): string | null => {
      const names = [
        ...new Set(branchIds.map((bid) => branchNameById.get(bid) ?? bid).filter(Boolean)),
      ];
      if (names.length) return names.join(' / ');
      return locBranchName ?? null;
    };

    const changes: WorkApprovalHistoryChange[] = [];
    if (nextType !== prevType) {
      changes.push({
        field: 'exceptionType',
        label: 'Loại đơn',
        before: ATTENDANCE_EXCEPTION_VI_LABEL[prevType] ?? prevType,
        after: ATTENDANCE_EXCEPTION_VI_LABEL[nextType] ?? nextType,
      });
    }
    if (workDateChanged) {
      changes.push({
        field: 'workDate',
        label: 'Ngày áp dụng',
        before: formatVnDateIso(beforeWorkDateStr),
        after: formatVnDateIso(nextWorkDateStr),
      });
    }
    if (effectiveNextWorkScheduleId !== prevWorkScheduleId) {
      changes.push({
        field: 'workScheduleId',
        label: 'Ca làm',
        before: prevScheduleName,
        after:
          effectiveNextSchedule?.name ??
          (nextType === 'WRONG_SCHEDULE' && nextManualScheduleTimes ? 'Ca thủ công' : null),
      });
    }
    const prevBranchSummary = formatBranchSummary(
      prevBranchIds,
      prevBranchLocation?.branch?.name ?? null,
    );
    const nextBranchSummary = formatBranchSummary(
      nextWorkScheduleBranchIds,
      nextBranchLocation?.branch?.name ?? null,
    );
    if (
      prevBranchIds.join(',') !== nextWorkScheduleBranchIds.join(',') ||
      prevBranchLocationId !== nextBranchLocationId
    ) {
      if (prevBranchSummary !== nextBranchSummary) {
        changes.push({
          field: 'branch',
          label: 'Chi nhánh',
          before: prevBranchSummary,
          after: nextBranchSummary,
        });
      }
    }

    const prevIn1 = formatTimeInTz(prevIn1Raw, timezone);
    const prevOut1 = formatTimeInTz(prevOut1Raw, timezone);
    const nextIn1 = formatTimeInTz(nextProposedCheckIn, timezone);
    const nextOut1 = formatTimeInTz(nextProposedCheckOut, timezone);
    if (prevIn1 !== nextIn1 || prevOut1 !== nextOut1) {
      changes.push({
        field: 'shift1',
        label: 'Ca 1',
        before: formatShiftRangeText(prevIn1, prevOut1),
        after: formatShiftRangeText(nextIn1, nextOut1),
      });
    }

    const prevIn2 = formatTimeInTz(prevIn2Raw, timezone);
    const prevOut2 = formatTimeInTz(prevOut2Raw, timezone);
    const nextIn2 = formatTimeInTz(nextProposedCheckIn2, timezone);
    const nextOut2 = formatTimeInTz(nextProposedCheckOut2, timezone);
    if (prevIn2 !== nextIn2 || prevOut2 !== nextOut2) {
      changes.push({
        field: 'shift2',
        label: 'Ca 2',
        before: formatShiftRangeText(prevIn2, prevOut2),
        after: formatShiftRangeText(nextIn2, nextOut2),
      });
    }

    if (nextOvertimeMinutes !== prevOvertimeMinutes) {
      changes.push({
        field: 'overtimeMinutes',
        label: 'Tăng ca',
        before: prevOvertimeMinutes !== null ? `${prevOvertimeMinutes} phút` : null,
        after: nextOvertimeMinutes !== null ? `${nextOvertimeMinutes} phút` : null,
      });
    }
    const formatManualTimesLabel = (
      val: {
        startTime: string;
        endTime: string;
        secondStartTime?: string | null;
        secondEndTime?: string | null;
      } | null,
    ) =>
      val
        ? val.secondStartTime && val.secondEndTime
          ? `Ca 1: ${val.startTime}–${val.endTime} · Ca 2: ${val.secondStartTime}–${val.secondEndTime}`
          : `${val.startTime}–${val.endTime}`
        : null;
    if (
      formatManualTimesLabel(nextManualScheduleTimes) !==
      formatManualTimesLabel(prevManualScheduleTimes)
    ) {
      changes.push({
        field: 'manualScheduleTimes',
        label: nextType === 'WRONG_SCHEDULE' ? 'Khung giờ ca thủ công' : 'Khung giờ ca làm thêm',
        before: formatManualTimesLabel(prevManualScheduleTimes),
        after: formatManualTimesLabel(nextManualScheduleTimes),
      });
    }
    if (nextTargetEmployeeId !== prevTargetEmployeeId) {
      const prevTargetEmp = prevTargetEmployeeId
        ? await this.prisma.employee.findUnique({
            where: { id: prevTargetEmployeeId },
            select: { fullName: true },
          })
        : null;
      changes.push({
        field: 'targetEmployeeId',
        label: 'Nhân viên gắn lượt chấm',
        before: prevTargetEmp?.fullName ?? prevTargetEmployeeId,
        after: nextTargetEmployeeName ?? nextTargetEmployeeId,
      });
    }
    const prevReason = before.approvalRequestNote ?? '';
    if (nextReason !== prevReason) {
      changes.push({
        field: 'reason',
        label: 'Nội dung / Lý do',
        before: prevReason || null,
        after: nextReason || null,
      });
    }

    const editNote = dto.editNote?.trim() || null;
    if (changes.length === 0 && !editNote) {
      throw new BadRequestException('Chưa có thông tin nào thay đổi');
    }

    // Build clean single approval item (replaces previous independent items cleanly)
    const nextItem: NonNullable<AttendanceApprovalUpdate['items']>[number] = {
      type: nextType,
      decision: 'PENDING',
      ...(prevItem?.note ? { note: prevItem.note } : {}),
      ...(nextProposedCheckIn ? { proposedCheckIn: nextProposedCheckIn.toISOString() } : {}),
      ...(nextProposedCheckOut ? { proposedCheckOut: nextProposedCheckOut.toISOString() } : {}),
      ...(nextProposedCheckIn2 ? { proposedCheckIn2: nextProposedCheckIn2.toISOString() } : {}),
      ...(nextProposedCheckOut2 ? { proposedCheckOut2: nextProposedCheckOut2.toISOString() } : {}),
      ...(effectiveNextWorkScheduleId
        ? {
            workScheduleId: effectiveNextWorkScheduleId,
            ...(effectiveNextSchedule?.name
              ? { workScheduleName: effectiveNextSchedule.name }
              : {}),
          }
        : {}),
      ...(nextWorkScheduleBranchIds.length
        ? { workScheduleBranchIds: nextWorkScheduleBranchIds }
        : {}),
      ...(nextBranchLocationId ? { branchLocationId: nextBranchLocationId } : {}),
      ...(nextTargetEmployeeId ? { targetEmployeeId: nextTargetEmployeeId } : {}),
      ...(nextOvertimeMinutes !== null ? { overtimeMinutes: nextOvertimeMinutes } : {}),
      ...(nextManualScheduleTimes !== null ? { manualScheduleTimes: nextManualScheduleTimes } : {}),
      ...(prevItem?.missingPunchPenalty !== undefined
        ? { missingPunchPenalty: prevItem.missingPunchPenalty }
        : {}),
    };

    const buildApprovalUpdateJson = (
      preservedShadows: NonNullable<AttendanceApprovalUpdate['items']>,
    ): Prisma.InputJsonValue => {
      const payload: AttendanceApprovalUpdate = {
        items: [...preservedShadows, nextItem],
        ...(beforeApprovalUpdate.reviewState
          ? { reviewState: beforeApprovalUpdate.reviewState }
          : {}),
        ...(beforeApprovalUpdate.appliesTo ? { appliesTo: beforeApprovalUpdate.appliesTo } : {}),
        ...(effectiveNextWorkScheduleId ? { workScheduleId: effectiveNextWorkScheduleId } : {}),
        ...(nextWorkScheduleBranchIds.length
          ? { workScheduleBranchIds: nextWorkScheduleBranchIds }
          : {}),
        ...(nextBranchLocationId ? { branchLocationId: nextBranchLocationId } : {}),
        ...(nextTargetEmployeeId ? { targetEmployeeId: nextTargetEmployeeId } : {}),
        ...(nextProposedCheckIn ? { proposedCheckIn: nextProposedCheckIn.toISOString() } : {}),
        ...(nextProposedCheckOut ? { proposedCheckOut: nextProposedCheckOut.toISOString() } : {}),
        ...(nextProposedCheckIn2 ? { proposedCheckIn2: nextProposedCheckIn2.toISOString() } : {}),
        ...(nextProposedCheckOut2
          ? { proposedCheckOut2: nextProposedCheckOut2.toISOString() }
          : {}),
        ...(nextOvertimeMinutes !== null ? { overtimeMinutes: nextOvertimeMinutes } : {}),
      };
      return payload as unknown as Prisma.InputJsonValue;
    };

    const nextExceptionTypeColumn = (
      nextType === 'OVERTIME' || nextType === 'MANUAL_ATTENDANCE' ? 'OTHER' : nextType
    ) as never;

    const { targetId, previousId } = await this.prisma.$transaction(
      async (tx) => {
        const fresh = await tx.attendance.findUnique({
          where: { id: before.id },
          include: { sessions: { select: { id: true } } },
        });
        if (!fresh || fresh.approvalStatus !== 'PENDING') {
          throw new ConflictException('Trạng thái phiếu chấm công đã thay đổi; vui lòng tải lại');
        }

        if (!workDateChanged) {
          await tx.attendance.update({
            where: { id: before.id },
            data: {
              exceptionType: nextExceptionTypeColumn,
              approvalRequestNote: nextReason,
              approvalUpdate: buildApprovalUpdateJson(shadowItems),
              ...(effectiveNextWorkScheduleId
                ? {
                    manualWorkScheduleId: effectiveNextWorkScheduleId,
                    manualWorkScheduleName: effectiveNextSchedule?.name ?? null,
                  }
                : nextType === 'WRONG_SCHEDULE' && nextManualScheduleTimes
                  ? {
                      manualWorkScheduleId: null,
                      manualWorkScheduleName: 'Thủ công',
                    }
                  : dto.workScheduleId === null
                    ? {
                        manualWorkScheduleId: null,
                        manualWorkScheduleName: null,
                      }
                    : {}),
            },
          });
          await tx.auditLog.create({
            data: {
              actorId: ctx.actorId ?? null,
              action: 'UPDATE',
              entity: 'AttendanceApprovalRequest',
              entityId: before.id,
              before: {
                workDate: beforeWorkDateStr,
                exceptionType: prevType,
                approvalRequestNote: prevReason,
              } as unknown as Prisma.InputJsonValue,
              after: {
                operation: 'UPDATE',
                editedByManager: true,
                editNote,
                note: editNote,
                changes,
                workDate: nextWorkDateStr,
                exceptionType: nextType,
                approvalStatus: 'PENDING',
              } as unknown as Prisma.InputJsonValue,
            },
          });
          return { targetId: before.id, previousId: null as string | null };
        }

        // workDateChanged === true
        const target = await tx.attendance.findUnique({
          where: {
            employeeId_workDate: {
              employeeId: before.employeeId,
              workDate: nextWorkDate,
            },
          },
          include: { sessions: { select: { id: true } } },
        });

        let targetShadowItems: NonNullable<AttendanceApprovalUpdate['items']> = [];
        if (target) {
          const targetUpdate = (target.approvalUpdate &&
          typeof target.approvalUpdate === 'object' &&
          !Array.isArray(target.approvalUpdate)
            ? target.approvalUpdate
            : {}) as unknown as AttendanceApprovalUpdate;
          const targetRawItems = Array.isArray(targetUpdate.items) ? targetUpdate.items : [];
          targetShadowItems = targetRawItems.filter((it) =>
            Boolean(it.fromCorrectionId || it.source === 'CORRECTION'),
          );
          const targetIndependentItems = targetRawItems.filter(
            (it) => !it.fromCorrectionId && it.source !== 'CORRECTION',
          );
          const targetHasApproval = Boolean(
            target.approvalStatus !== 'APPROVED' ||
              targetUpdate.reviewState === 'NEEDS_MORE_INFO' ||
              target.exceptionType ||
              target.approvalRequestNote?.trim() ||
              targetIndependentItems.length > 0,
          );
          if (targetHasApproval) {
            throw new ConflictException(
              'Ngày mới đã có phiếu xin duyệt chấm công khác của nhân viên này',
            );
          }
        }

        const hasRealAttendanceOnOldRow = Boolean(
          fresh.sessions.length > 0 ||
            fresh.checkInAt ||
            fresh.checkOutAt ||
            fresh.checkInPhotoUrl ||
            fresh.checkOutPhotoUrl ||
            shadowItems.length > 0,
        );

        let nextTargetId: string;
        if (!hasRealAttendanceOnOldRow && !target) {
          // Pure shell row and target date has no Attendance row: update workDate in place.
          await tx.attendance.update({
            where: { id: before.id },
            data: {
              workDate: nextWorkDate,
              exceptionType: nextExceptionTypeColumn,
              approvalRequestNote: nextReason,
              approvalUpdate: buildApprovalUpdateJson([]),
              manualWorkScheduleId: effectiveNextWorkScheduleId,
              manualWorkScheduleName:
                effectiveNextSchedule?.name ??
                (nextType === 'WRONG_SCHEDULE' && nextManualScheduleTimes ? 'Thủ công' : null),
            },
          });
          nextTargetId = before.id;
        } else {
          if (hasRealAttendanceOnOldRow) {
            // Preserve real attendance punches & sessions on the old date; clear only approval fields.
            await tx.attendance.update({
              where: { id: before.id },
              data: {
                approvalStatus: 'APPROVED',
                exceptionType: null,
                approvalRequestNote: null,
                approvalUpdate: shadowItems.length
                  ? ({ items: shadowItems } as unknown as Prisma.InputJsonValue)
                  : Prisma.JsonNull,
                approvalEvidencePhotoUrls: [],
                approvalReviewedAt: null,
                approvalReviewedById: null,
                approvalReviewNote: null,
              },
            });
          }

          if (target) {
            await tx.attendance.update({
              where: { id: target.id },
              data: {
                approvalStatus: 'PENDING',
                exceptionType: nextExceptionTypeColumn,
                approvalRequestNote: nextReason,
                approvalEvidencePhotoUrls: fresh.approvalEvidencePhotoUrls,
                approvalReviewedAt: fresh.approvalReviewedAt,
                approvalReviewedById: fresh.approvalReviewedById,
                approvalReviewNote: fresh.approvalReviewNote,
                approvalUpdate: buildApprovalUpdateJson(targetShadowItems),
                ...(nextWorkScheduleId
                  ? {
                      manualWorkScheduleId: nextWorkScheduleId,
                      manualWorkScheduleName: nextSchedule?.name ?? null,
                    }
                  : {}),
              },
            });
            nextTargetId = target.id;
          } else {
            const created = await tx.attendance.create({
              data: {
                employeeId: before.employeeId,
                workDate: nextWorkDate,
                status: 'ABSENT',
                approvalStatus: 'PENDING',
                exceptionType: nextExceptionTypeColumn,
                approvalRequestNote: nextReason,
                approvalEvidencePhotoUrls: fresh.approvalEvidencePhotoUrls,
                approvalReviewedAt: fresh.approvalReviewedAt,
                approvalReviewedById: fresh.approvalReviewedById,
                approvalReviewNote: fresh.approvalReviewNote,
                approvalUpdate: buildApprovalUpdateJson([]),
                manualWorkScheduleId: nextWorkScheduleId,
                manualWorkScheduleName: nextSchedule?.name ?? null,
                ...(fresh.deviceInfo
                  ? { deviceInfo: fresh.deviceInfo as Prisma.InputJsonValue }
                  : {}),
              },
              select: { id: true },
            });
            nextTargetId = created.id;
          }

          // Re-link approval audit trail to the target Attendance ID so full history is preserved.
          await tx.auditLog.updateMany({
            where: {
              entity: 'AttendanceApprovalRequest',
              entityId: before.id,
            },
            data: { entityId: nextTargetId },
          });

          if (!hasRealAttendanceOnOldRow) {
            if (typeof tx.attendanceCorrectionRequest?.updateMany === 'function') {
              await tx.attendanceCorrectionRequest.updateMany({
                where: { attendanceId: before.id },
                data: { attendanceId: null },
              });
            }
            await tx.attendance.delete({ where: { id: before.id } });
          }
        }

        const movedFromId = nextTargetId !== before.id ? before.id : null;
        await tx.auditLog.create({
          data: {
            actorId: ctx.actorId ?? null,
            action: 'UPDATE',
            entity: 'AttendanceApprovalRequest',
            entityId: nextTargetId,
            before: {
              attendanceId: before.id,
              workDate: beforeWorkDateStr,
              exceptionType: prevType,
              approvalRequestNote: prevReason,
            } as unknown as Prisma.InputJsonValue,
            after: {
              operation: 'UPDATE',
              editedByManager: true,
              editNote,
              note: editNote,
              changes,
              previousAttendanceId: movedFromId,
              previousWorkDate: beforeWorkDateStr,
              workDate: nextWorkDateStr,
              exceptionType: nextType,
              approvalStatus: 'PENDING',
            } as unknown as Prisma.InputJsonValue,
          },
        });

        return { targetId: nextTargetId, previousId: movedFromId };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    const item = await this.getUnifiedAttendanceApprovalById(targetId);
    return {
      item,
      previousId,
      changes,
      editNote,
    };
  }

  async checkPolicy() {
    const [setting] = await this.prisma.$queryRaw<
      Array<{
        livenessMode: string | null;
        faceRecognitionEnabled: boolean | null;
        attendanceMovementSensitivity: number | null;
        attendancePhotoEnhancementEnabled: boolean | null;
      }>
    >`SELECT
      "livenessMode"::text AS "livenessMode",
      "faceRecognitionEnabled",
      "attendanceMovementSensitivity",
      "attendancePhotoEnhancementEnabled"
    FROM "company_settings" WHERE id = 'default' LIMIT 1`;
    return {
      requireGps: true,
      livenessMode: this.normalizedLivenessPolicy(setting?.livenessMode),
      faceRecognitionEnabled: setting?.faceRecognitionEnabled ?? true,
      attendanceMovementSensitivity: setting?.attendanceMovementSensitivity ?? 2,
      attendancePhotoEnhancementEnabled: setting?.attendancePhotoEnhancementEnabled ?? false,
    };
  }

  async listRequestBranches() {
    return this.prisma.branch.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async issueLivenessChallenge(actorId: string) {
    const policy = await this.livenessPolicy();
    if (policy === 'NONE') return { challenge: 'NONE' as const, token: '', expiresAt: new Date() };
    const choices: Record<Exclude<LivenessPolicy, 'NONE'>, IssuedLivenessChallenge[]> = {
      TURN_HEAD: ['TURN_LEFT', 'TURN_RIGHT'],
      SMILE: ['SMILE'],
      NOD: ['NOD'],
      RANDOM: ['TURN_LEFT', 'TURN_RIGHT', 'SMILE', 'NOD'],
    };
    const allowed = choices[policy];
    const challenge = allowed[Math.floor(Math.random() * allowed.length)];
    const expiresAt = new Date(Date.now() + 20_000);
    const nonce = randomUUID();
    const payload = `${actorId}:${challenge}:${expiresAt.getTime()}:${nonce}`;
    return {
      challenge,
      expiresAt,
      token: `${Buffer.from(payload).toString('base64url')}.${this.signLivenessPayload(payload)}`,
    };
  }

  private branchEmployeeWhere(branchIds: string[]): Prisma.EmployeeWhereInput {
    if (!branchIds.length) return { id: '__no_assigned_branch__' };
    const now = new Date();
    return {
      OR: [
        { primaryBranchId: { in: branchIds } },
        {
          branchAssignments: {
            some: {
              branchId: { in: branchIds },
              effectiveFrom: { lte: now },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }],
            },
          },
        },
      ],
    };
  }

  async assertEmployeeInBranches(employeeId: string, branchIds: string[]) {
    const employee = await this.prisma.employee.findFirst({
      where: {
        id: employeeId,
        deletedAt: null,
        ...this.branchEmployeeWhere(branchIds),
      },
      select: { id: true },
    });
    if (!employee)
      throw new ForbiddenException('Không có quyền xử lý phiếu ngoài chi nhánh được phân quyền');
  }

  async assertAttendanceInBranches(attendanceId: string, branchIds: string[]) {
    const attendance = await this.prisma.attendance.findUnique({
      where: { id: attendanceId },
      select: { employeeId: true },
    });
    if (!attendance) throw new NotFoundException('Không tìm thấy bản ghi chấm công');
    await this.assertEmployeeInBranches(attendance.employeeId, branchIds);
  }

  async list(
    query: AttendanceQueryDto,
    scopeEmployeeId?: string | null,
    includeAuditPhotos = false,
    branchIds?: string[],
    branchPeriod?: { from: Date; to: Date },
    take: number | null = 200,
  ) {
    const where: Prisma.AttendanceWhereInput = {};
    const queryEmployeeIds = query.employeeId?.split(',').filter(Boolean) ?? [];
    // Non-privileged users are locked to their own records.
    if (scopeEmployeeId) where.employeeId = scopeEmployeeId;
    else if (queryEmployeeIds.length) {
      where.employeeId =
        queryEmployeeIds.length > 1 ? { in: queryEmployeeIds } : queryEmployeeIds[0];
    }
    const andFilters: Prisma.AttendanceWhereInput[] = [];
    if (branchIds) {
      if (!branchIds.length) return [];
      const from = branchPeriod?.from ?? new Date();
      const to = branchPeriod?.to ?? new Date();
      const scopedLocations = await this.prisma.branchLocation.findMany({
        where: { branchId: { in: branchIds } },
        select: { id: true },
      });
      const scopedLocationIds = scopedLocations.map((location) => location.id);
      const scheduleWorkDateFilter: Prisma.DateTimeFilter | Date = query.date
        ? workDateFromIsoDate(query.date)
        : {
            ...(query.from ? { gte: workDateFromIsoDate(query.from) } : { gte: from }),
            ...(query.to ? { lte: workDateFromIsoDate(query.to) } : { lte: to }),
          };
      andFilters.push({
        OR: [
          {
            employee: {
              OR: [
                { primaryBranchId: { in: branchIds } },
                {
                  branchAssignments: {
                    some: {
                      branchId: { in: branchIds },
                      effectiveFrom: { lte: to },
                      OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }],
                    },
                  },
                },
                {
                  dailySchedules: {
                    some: {
                      workDate: scheduleWorkDateFilter,
                      segments: { some: { branchId: { in: branchIds } } },
                    },
                  },
                },
              ],
            },
          },
          ...(scopedLocationIds.length
            ? [
                { checkInLocationId: { in: scopedLocationIds } },
                { checkOutLocationId: { in: scopedLocationIds } },
                { sessions: { some: { checkInLocationId: { in: scopedLocationIds } } } },
                { sessions: { some: { checkOutLocationId: { in: scopedLocationIds } } } },
              ]
            : []),
        ],
      });
    }
    if (query.branchId) {
      const locations = await this.prisma.branchLocation.findMany({
        where: { branchId: query.branchId },
        select: { id: true },
      });
      const locationIds = locations.map((location) => location.id);
      if (locationIds.length) {
        andFilters.push({
          OR: [
            { checkInLocationId: { in: locationIds } },
            { checkOutLocationId: { in: locationIds } },
            { sessions: { some: { checkInLocationId: { in: locationIds } } } },
            { sessions: { some: { checkOutLocationId: { in: locationIds } } } },
          ],
        });
      } else {
        where.id = '__no_attendance_location__';
      }
    }
    const rootedOnlyFilter = query.rootedOnly === 'true' || query.rootedOnly === '1';
    const isStatusVirtualFilter =
      query.status === 'WRONG_SHIFT' || query.status === 'FORGOT_CHECKOUT';
    const isVirtualFlagFilter = isStatusVirtualFilter || rootedOnlyFilter;
    if (query.status === 'WRONG_SHIFT') {
      andFilters.push({
        checkInAt: { not: null },
        status: { notIn: ['LEAVE', 'PERMIT', 'ABSENT'] },
      });
    } else if (query.status === 'FORGOT_CHECKOUT') {
      andFilters.push({
        status: { notIn: ['LEAVE', 'PERMIT', 'ABSENT'] },
        OR: [
          { checkInAt: { not: null }, checkOutAt: null },
          { sessions: { some: { checkOutAt: null } } },
        ],
      });
    }
    if (andFilters.length) {
      where.AND = andFilters;
    }
    if (
      query.status &&
      !isStatusVirtualFilter &&
      query.status !== 'NOT_ARRIVED' &&
      query.status !== 'ABSENT'
    )
      where.status = query.status as Prisma.AttendanceWhereInput['status'];
    if (query.approvalStatus) where.approvalStatus = query.approvalStatus;
    if (query.date) {
      where.workDate = workDateFromIsoDate(query.date);
    } else if (query.from || query.to) {
      where.workDate = {
        ...(query.from ? { gte: workDateFromIsoDate(query.from) } : {}),
        ...(query.to ? { lte: workDateFromIsoDate(query.to) } : {}),
      };
    }

    const records = await this.prisma.attendance.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            fullName: true,
            employeeNo: true,
            employmentType: true,
          },
        },
        sessions: {
          select: {
            id: true,
            sequence: true,
            checkInAt: true,
            checkOutAt: true,
            checkInLocationId: true,
            checkOutLocationId: true,
            checkInPhotoUrl: true,
            checkOutPhotoUrl: true,
            checkOutUpdateCount: true,
            source: true,
            editedById: true,
            editedAt: true,
          },
          orderBy: { sequence: 'asc' },
        },
      },
      orderBy: [{ workDate: 'desc' }, { checkInAt: 'desc' }],
      ...(take === null || isVirtualFlagFilter ? {} : { take }),
    });
    const locationIds = records
      .flatMap((record) =>
        record.sessions.flatMap((session) => [
          session.checkInLocationId,
          session.checkOutLocationId,
        ]),
      )
      .filter((id): id is string => Boolean(id));
    const locations = await this.prisma.branchLocation.findMany({
      where: { id: { in: locationIds } },
      select: { id: true, branch: { select: { name: true } } },
    });
    const branchByLocation = new Map(
      locations.map((location) => [location.id, location.branch.name]),
    );
    const corrections = await this.prisma.attendanceCorrectionRequest.findMany({
      where: { attendanceId: { in: records.map((record) => record.id) } },
      select: { attendanceId: true, status: true, reason: true },
      orderBy: { updatedAt: 'desc' },
    });
    const correctionByAttendance = new Map<string, { status: string; reason: string }>();
    for (const correction of corrections) {
      if (correction.attendanceId && !correctionByAttendance.has(correction.attendanceId))
        correctionByAttendance.set(correction.attendanceId, {
          status: correction.status,
          reason: correction.reason,
        });
    }
    const assignments = await this.prisma.employeeWorkScheduleAssignment.findMany({
      where: {
        employeeId: { in: records.map((record) => record.employeeId) },
      },
      include: { workSchedule: true },
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
    });
    const dailySchedules = await this.prisma.employeeDailySchedule.findMany({
      where: {
        employeeId: { in: records.map((record) => record.employeeId) },
        workDate: { in: records.map((record) => record.workDate) },
      },
      include: {
        workSchedule: true,
        segments: {
          orderBy: { sequence: 'asc' },
          select: { startTime: true, endTime: true },
        },
      },
    });
    const overrides = await this.prisma.employeeScheduleOverride.findMany({
      where: {
        employeeId: { in: records.map((record) => record.employeeId) },
        workDate: { in: records.map((record) => record.workDate) },
      },
      include: { workSchedule: true },
    });
    const recordEmployeeIds = [...new Set(records.map((record) => record.employeeId))];
    const manualWorkScheduleIds = [
      ...new Set(
        records
          .map((record) => record.manualWorkScheduleId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const recordMonthStarts = [
      ...new Map(
        records.map((record) => {
          const monthStart = new Date(
            Date.UTC(record.workDate.getUTCFullYear(), record.workDate.getUTCMonth(), 1),
          );
          return [monthStart.getTime(), monthStart] as const;
        }),
      ).values(),
    ];
    const workDateTimes = records.map((record) => record.workDate.getTime());
    const minRecordWorkDate = workDateTimes.length ? new Date(Math.min(...workDateTimes)) : null;
    const maxRecordWorkDate = workDateTimes.length ? new Date(Math.max(...workDateTimes)) : null;
    const [setting, policyMap, approvedLeaves, manualWorkSchedules, generatedRosterMonths] =
      await Promise.all([
        this.prisma.companySetting.findUnique({
          where: { id: 'default' },
          select: {
            timezone: true,
            latePenaltyPerMinute: true,
            missingPunchPenalty: true,
            overtimeTriggerMinutes: true,
            workUnitMode: true,
          },
        }),
        this.loadEmploymentTypePolicies(),
        recordEmployeeIds.length &&
        minRecordWorkDate &&
        maxRecordWorkDate &&
        typeof this.prisma.leaveRequest?.findMany === 'function'
          ? this.prisma.leaveRequest.findMany({
              where: {
                employeeId: { in: recordEmployeeIds },
                status: 'APPROVED',
                startDate: { lte: maxRecordWorkDate },
                endDate: { gte: minRecordWorkDate },
              },
              select: { employeeId: true, startDate: true, endDate: true },
            })
          : Promise.resolve([]),
        manualWorkScheduleIds.length && typeof this.prisma.workSchedule?.findMany === 'function'
          ? this.prisma.workSchedule.findMany({
              where: { id: { in: manualWorkScheduleIds } },
              select: {
                id: true,
                name: true,
                startTime: true,
                endTime: true,
                secondStartTime: true,
                secondEndTime: true,
              },
            })
          : Promise.resolve(
              [] as Array<{
                id: string;
                name: string;
                startTime: string;
                endTime: string;
                secondStartTime: string | null;
                secondEndTime: string | null;
              }>,
            ),
        recordMonthStarts.length && typeof this.prisma.workRosterMonth?.findMany === 'function'
          ? this.prisma.workRosterMonth.findMany({
              where: { monthStart: { in: recordMonthStarts } },
              select: { monthStart: true },
            })
          : Promise.resolve([]),
      ]);
    const manualWorkScheduleById = new Map(
      manualWorkSchedules.map((schedule) => [schedule.id, schedule]),
    );
    const generatedRosterMonthTimes = new Set(
      generatedRosterMonths.map((item) => item.monthStart.getTime()),
    );
    const now = new Date();
    const timezone = resolveSafeTimezone(setting?.timezone);
    const resolvedByKey =
      records.length > 0
        ? await this.getEffectiveResolver().resolveKeys(
            records.map((r) => ({ employeeId: r.employeeId, workDate: r.workDate })),
            { timezone, now },
          )
        : new Map<string, ResolvedAttendanceDay>();
    const attendanceRows = await Promise.all(
      records.map(async (record) => {
        const empType =
          (record.employee as { employmentType?: string } | undefined)?.employmentType ===
          'PART_TIME'
            ? 'PART_TIME'
            : 'FULL_TIME';
        const policy = policyMap.get(empType) ?? defaultEmploymentTypePolicy(empType, setting);
        const recordDateIso = record.workDate.toISOString().slice(0, 10);
        const resolvedDay = resolvedByKey.get(`${record.employeeId}:${recordDateIso}`);
        const assignment = assignments.find(
          (item) =>
            item.employeeId === record.employeeId &&
            item.effectiveFrom <= record.workDate &&
            (!item.effectiveTo || item.effectiveTo >= record.workDate) &&
            (!item.weekdays.length || item.weekdays.includes(record.workDate.getUTCDay())),
        );
        const daily = dailySchedules.find(
          (item) =>
            item.employeeId === record.employeeId &&
            item.workDate.getTime() === record.workDate.getTime(),
        );
        const override = overrides.find(
          (item) =>
            item.employeeId === record.employeeId &&
            item.workDate.getTime() === record.workDate.getTime(),
        );
        const approvalUpdate = (record.approvalUpdate ?? {}) as unknown as AttendanceApprovalUpdate;
        const manualSchedule =
          record.approvalStatus === 'APPROVED' &&
          approvalUpdate.manualScheduleTimes?.startTime &&
          approvalUpdate.manualScheduleTimes?.endTime
            ? {
                id: 'manual',
                name: 'Thủ công',
                startTime: approvalUpdate.manualScheduleTimes.startTime,
                endTime: approvalUpdate.manualScheduleTimes.endTime,
                secondStartTime: approvalUpdate.manualScheduleTimes.secondStartTime ?? null,
                secondEndTime: approvalUpdate.manualScheduleTimes.secondEndTime ?? null,
              }
            : null;
        const manualWorkSchedule =
          record.approvalStatus === 'APPROVED' && record.manualWorkScheduleId
            ? (manualWorkScheduleById.get(record.manualWorkScheduleId) ?? null)
            : null;
        const recordMonthStartTime = Date.UTC(
          record.workDate.getUTCFullYear(),
          record.workDate.getUTCMonth(),
          1,
        );
        const hasGeneratedRosterMonth = generatedRosterMonthTimes.has(recordMonthStartTime);
        const fallbackSchedule = manualSchedule
          ? manualSchedule
          : manualWorkSchedule
            ? manualWorkSchedule
            : daily
              ? {
                  ...daily.workSchedule,
                  name: daily.scheduleName,
                  startTime: daily.segments[0]?.startTime ?? daily.workSchedule.startTime,
                  endTime: daily.segments[0]?.endTime ?? daily.workSchedule.endTime,
                  secondStartTime: daily.segments[1]?.startTime ?? null,
                  secondEndTime: daily.segments[1]?.endTime ?? null,
                }
              : (override?.workSchedule ??
                (hasGeneratedRosterMonth ? undefined : assignment?.workSchedule));
        const schedule = resolvedDay?.effective.schedule ?? fallbackSchedule;
        const hasApprovedLeave =
          resolvedDay?.effective.hasApprovedLeave ??
          approvedLeaves.some(
            (leave) =>
              leave.employeeId === record.employeeId &&
              leave.startDate <= record.workDate &&
              leave.endDate >= record.workDate,
          );
        const effectiveSessionsForCalc = resolvedDay
          ? resolvedDay.effective.sessions
              .filter((s): s is typeof s & { checkInAt: string } => Boolean(s.checkInAt))
              .map((s) => ({
                id: s.id ?? undefined,
                sequence: s.sequence,
                checkInAt: new Date(s.checkInAt),
                checkOutAt: s.checkOutAt ? new Date(s.checkOutAt) : null,
              }))
          : record.sessions;
        const evaluatedFlags = evaluateAttendanceStatusFlags({
          workDate: record.workDate,
          status: resolvedDay?.effective.status ?? record.status,
          hasApprovedLeave,
          schedule,
          sessions: effectiveSessionsForCalc,
          fallbackCheckInAt: resolvedDay?.effective.checkInAt ?? record.checkInAt,
          fallbackCheckOutAt: resolvedDay?.effective.checkOutAt ?? record.checkOutAt,
          timezone,
          now,
        });
        const segments = schedule
          ? [
              { start: schedule.startTime, end: schedule.endTime },
              ...(schedule.secondStartTime && schedule.secondEndTime
                ? [
                    {
                      start: schedule.secondStartTime,
                      end: schedule.secondEndTime,
                    },
                  ]
                : []),
            ]
          : [];
        const approvalReasons =
          approvalUpdate.items?.map((item) => item.type) ??
          (record.exceptionType ? [record.exceptionType] : []);
        const missedPunchItem = approvalUpdate.items?.find((item) => item.type === 'MISSED_PUNCH');
        const correction = correctionByAttendance.get(record.id);
        const overtimeApprovedMinutes =
          resolvedDay?.effective.overtimeApprovedMinutes ??
          approvalUpdate.items?.reduce(
            (total, item) =>
              item.type === 'OVERTIME' && item.decision === 'APPROVED'
                ? total + (item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? 0)
                : total,
            0,
          ) ??
          0;
        const lateArrivalApproved =
          resolvedDay?.effective.latePenaltyWaived ??
          (record.latePenaltyWaived ||
            Boolean(
              approvalUpdate.items?.some(
                (item) => item.type === 'LATE_ARRIVAL' && item.decision === 'APPROVED',
              ),
            ));
        const earlyLeaveApproved =
          resolvedDay?.effective.earlyLeavePenaltyWaived ??
          (Boolean(approvalUpdate.earlyLeavePenaltyWaived) ||
            Boolean(
              approvalUpdate.items?.some(
                (item) => item.type === 'EARLY_LEAVE' && item.decision === 'APPROVED',
              ),
            ));
        let totalMinutes = 0;
        let calculatedLateMinutes = 0;
        let effectiveLateMinutes = 0;
        let calculatedEarlyLeaveMinutes = 0;
        let effectiveEarlyLeaveMinutes = 0;
        for (const [index, segment] of segments.entries()) {
          const session = effectiveSessionsForCalc[index];
          if (!session || !schedule) continue;
          const [startHour, startMinute] = segment.start.split(':').map(Number);
          const [endHour, endMinute] = segment.end.split(':').map(Number);
          const start = startHour * 60 + startMinute;
          const end = endHour * 60 + endMinute;
          const checkIn = minutesInTimeZone(session.checkInAt, timezone);
          if (!lateArrivalApproved) {
            const segLate = Math.max(0, checkIn - start);
            calculatedLateMinutes += segLate;
            effectiveLateMinutes +=
              policy.graceMode === 'PER_SHIFT'
                ? applyPerShiftGrace(
                    segLate,
                    policy.lateGraceMinutesPerShift,
                    policy.graceExcessRule,
                  )
                : segLate;
          }
          if (!session.checkOutAt) continue;
          const checkOut = minutesInTimeZone(session.checkOutAt, timezone);
          totalMinutes += Math.max(0, Math.min(checkOut, end) - Math.max(checkIn, start));
          const segEarly = Math.max(0, end - checkOut);
          calculatedEarlyLeaveMinutes += segEarly;
          if (!earlyLeaveApproved) {
            effectiveEarlyLeaveMinutes +=
              policy.graceMode === 'PER_SHIFT'
                ? applyPerShiftGrace(
                    segEarly,
                    policy.earlyLeaveGraceMinutesPerShift,
                    policy.graceExcessRule,
                  )
                : segEarly;
          }
        }
        totalMinutes += overtimeApprovedMinutes;
        const attendanceBranchName =
          resolvedDay?.effective.attendanceBranchName ??
          ([
            ...new Set(
              record.sessions
                .flatMap((session) => [
                  branchByLocation.get(session.checkInLocationId ?? ''),
                  branchByLocation.get(session.checkOutLocationId ?? ''),
                ])
                .filter((name): name is string => Boolean(name)),
            ),
          ].join(', ') ||
            null);
        const deviceSecurity = extractDeviceSecurity(record.deviceInfo);
        return {
          ...this.withoutAuditPhotoKeys(record),
          isRootedDevice: deviceSecurity.isRooted,
          isEmulatorDevice: deviceSecurity.isEmulator,
          rootSignals: deviceSecurity.rootSignals,
          actual: resolvedDay?.actual ?? null,
          effective: resolvedDay?.effective ?? null,
          appliedSources: resolvedDay?.appliedSources ?? [],
          approvalReasons,
          approvalItems:
            approvalUpdate.items ??
            (record.exceptionType
              ? [
                  {
                    type: record.exceptionType,
                    decision: record.approvalStatus,
                  },
                ]
              : []),
          approvalCorrectionReason: correction?.reason ?? null,
          approvalEvidencePhotos: includeAuditPhotos
            ? await Promise.all(
                (record.approvalEvidencePhotoUrls ?? []).map((key) =>
                  this.storage.presignedDownload(key),
                ),
              )
            : [],
          sessions: await Promise.all(
            record.sessions.map(
              async (
                {
                  checkInLocationId,
                  checkOutLocationId,
                  checkInPhotoUrl,
                  checkOutPhotoUrl,
                  ...session
                },
                idx,
              ) => {
                const effectiveInKey =
                  checkInPhotoUrl ?? (idx === 0 ? record.checkInPhotoUrl : null);
                const effectiveOutKey =
                  checkOutPhotoUrl ??
                  (idx === record.sessions.length - 1 ? record.checkOutPhotoUrl : null);
                return {
                  ...session,
                  checkInLocationId,
                  checkOutLocationId,
                  checkInLocation: checkInLocationId
                    ? (branchByLocation.get(checkInLocationId) ?? null)
                    : null,
                  checkOutLocation: checkOutLocationId
                    ? (branchByLocation.get(checkOutLocationId) ?? null)
                    : null,
                  attendanceBranchName:
                    [
                      ...new Set(
                        [
                          branchByLocation.get(checkInLocationId ?? ''),
                          branchByLocation.get(checkOutLocationId ?? ''),
                        ].filter((name): name is string => Boolean(name)),
                      ),
                    ].join(', ') || null,
                  checkInPhoto:
                    includeAuditPhotos && effectiveInKey
                      ? await this.storage.presignedDownload(effectiveInKey)
                      : null,
                  checkOutPhoto:
                    includeAuditPhotos && effectiveOutKey
                      ? await this.storage.presignedDownload(effectiveOutKey)
                      : null,
                  matchedShiftSequence: evaluatedFlags.sessions[idx]?.matchedShiftSequence ?? null,
                  matchedShiftStartTime:
                    evaluatedFlags.sessions[idx]?.matchedShiftStartTime ?? null,
                  matchedShiftEndTime: evaluatedFlags.sessions[idx]?.matchedShiftEndTime ?? null,
                  isWrongShift: evaluatedFlags.sessions[idx]?.isWrongShift ?? false,
                  wrongShiftDeviationMinutes:
                    evaluatedFlags.sessions[idx]?.wrongShiftDeviationMinutes ?? null,
                  isForgotCheckout: evaluatedFlags.sessions[idx]?.isForgotCheckout ?? false,
                };
              },
            ),
          ),
          isWrongShift: evaluatedFlags.isWrongShift,
          isForgotCheckout: evaluatedFlags.isForgotCheckout,
          wrongShiftMinutes: evaluatedFlags.wrongShiftMinutes,
          statusFlags: evaluatedFlags.statusFlags,
          attendanceBranchName: attendanceBranchName ?? null,
          totalMinutes,
          lateMinutes: schedule ? calculatedLateMinutes : null,
          effectiveLateMinutes: schedule ? effectiveLateMinutes : null,
          earlyLeaveMinutes: schedule ? calculatedEarlyLeaveMinutes : null,
          effectiveEarlyLeaveMinutes: schedule
            ? earlyLeaveApproved
              ? 0
              : effectiveEarlyLeaveMinutes
            : null,
          latePenalty: schedule
            ? (approvalUpdate.manualLatePenalty ??
              (record.latePenaltyWaived
                ? 0
                : computePenaltyAmount(
                    effectiveLateMinutes,
                    policy.latePenaltyMode,
                    policy.latePenaltyAmount,
                    policy.latePenaltyMaxPerShift,
                  )))
            : null,
          earlyLeavePenalty: schedule
            ? earlyLeaveApproved
              ? 0
              : computePenaltyAmount(
                  effectiveEarlyLeaveMinutes,
                  policy.earlyLeavePenaltyMode,
                  policy.earlyLeavePenaltyAmount,
                  policy.earlyLeavePenaltyMaxPerShift,
                )
            : null,
          missingPunchPenalty: approvalReasons.includes('MISSED_PUNCH')
            ? Number(missedPunchItem?.missingPunchPenalty ?? policy.missingPunchPenalty)
            : null,
          manualReward: approvalUpdate.manualReward ?? null,
          workScheduleName:
            resolvedDay?.effective.schedule?.name ??
            (record.approvalStatus === 'APPROVED' ? record.manualWorkScheduleName : null) ??
            schedule?.name ??
            null,
          manualScheduleTimes: approvalUpdate.manualScheduleTimes ?? null,
          approvalDisplayStatus:
            correction?.status ??
            (record.approvalRequestNote || approvalUpdate.items?.length || record.exceptionType
              ? (approvalUpdate.reviewState ?? record.approvalStatus)
              : null),
        };
      }),
    );

    const today = workDateInTimeZone(new Date(), timezone);
    const rangeStart = query.date
      ? workDateFromIsoDate(query.date)
      : query.from
        ? workDateFromIsoDate(query.from)
        : monthStartInTimeZone(today, timezone);
    const requestedEnd = query.date
      ? workDateFromIsoDate(query.date)
      : query.to
        ? workDateFromIsoDate(query.to)
        : today;
    const rangeEnd = requestedEnd > today ? today : requestedEnd;
    const scheduledRows: Array<{
      id: string;
      workDate: Date;
      checkInAt: null;
      checkOutAt: null;
      status: string;
      livenessPassed: false;
      approvalStatus: 'APPROVED';
      employee: { id: string; fullName: string; employeeNo: string };
      sessions: [];
      workScheduleName: string;
      workScheduleTimes: string[];
      attendanceBranchName: string;
      isWrongShift: false;
      isForgotCheckout: false;
      wrongShiftMinutes: null;
      statusFlags: AttendanceStatusFlag[];
      isScheduledPlaceholder: true;
    }> = [];
    if (rangeStart <= rangeEnd && !query.approvalStatus && !isVirtualFlagFilter) {
      const rosterMonths = new Set<string>();
      for (
        let cursor = new Date(rangeStart);
        cursor <= rangeEnd;
        cursor.setUTCMonth(cursor.getUTCMonth() + 1, 1)
      ) {
        rosterMonths.add(
          `${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, '0')}`,
        );
      }
      const rosters = await Promise.all(
        [...rosterMonths].map((month) => this.workRoster.list(month, null, true)),
      );
      const occupancyRecords =
        query.status === 'ABSENT'
          ? await this.prisma.attendance.findMany({
              where: { ...where, status: undefined },
              select: { employeeId: true, workDate: true },
            })
          : records;
      const recordedShifts = new Set(
        occupancyRecords.map(
          (record) => `${record.employeeId}:${isoDateInTimeZone(record.workDate, timezone)}`,
        ),
      );
      const fromKey = isoDateInTimeZone(rangeStart, timezone);
      const toKey = isoDateInTimeZone(rangeEnd, timezone);
      for (const roster of rosters) {
        for (const entry of roster.entries) {
          const workDate = isoDateInTimeZone(new Date(entry.workDate), timezone);
          if (workDate < fromKey || workDate > toKey) continue;
          if (scopeEmployeeId === '__none__') continue;
          if (scopeEmployeeId && entry.employee.id !== scopeEmployeeId) continue;
          if (queryEmployeeIds.length && !queryEmployeeIds.includes(entry.employee.id)) continue;
          if (recordedShifts.has(`${entry.employee.id}:${workDate}`)) continue;
          if (branchIds && !entry.segments.some((segment) => branchIds.includes(segment.branch.id)))
            continue;
          if (
            query.branchId &&
            !entry.segments.some((segment) => segment.branch.id === query.branchId)
          )
            continue;
          const status = workDate < isoDateInTimeZone(today, timezone) ? 'ABSENT' : 'NOT_ARRIVED';
          if (query.status && query.status !== status) continue;
          scheduledRows.push({
            id: `scheduled:${entry.employee.id}:${workDate}`,
            workDate: new Date(entry.workDate),
            checkInAt: null,
            checkOutAt: null,
            status,
            livenessPassed: false,
            approvalStatus: 'APPROVED',
            employee: {
              id: entry.employee.id,
              fullName: entry.employee.fullName,
              employeeNo: entry.employee.employeeNo,
            },
            sessions: [],
            workScheduleName: entry.scheduleName,
            workScheduleTimes: entry.segments.map(
              (segment) => `${segment.startTime}–${segment.endTime}`,
            ),
            attendanceBranchName: entry.segments.map((segment) => segment.branch.name).join(', '),
            isWrongShift: false,
            isForgotCheckout: false,
            wrongShiftMinutes: null,
            statusFlags: [],
            isScheduledPlaceholder: true,
          });
        }
      }
    }

    const statusFilteredRows =
      query.status === 'WRONG_SHIFT'
        ? attendanceRows.filter((record) => record.isWrongShift)
        : query.status === 'FORGOT_CHECKOUT'
          ? attendanceRows.filter((record) => record.isForgotCheckout)
          : query.status
            ? attendanceRows.filter((record) => record.status === query.status)
            : attendanceRows;
    const filteredAttendanceRows = rootedOnlyFilter
      ? statusFilteredRows.filter((record) => record.isRootedDevice)
      : statusFilteredRows;
    const sortedRows = [...filteredAttendanceRows, ...scheduledRows].sort((a, b) => {
      const dateOrder = new Date(b.workDate).getTime() - new Date(a.workDate).getTime();
      if (dateOrder) return dateOrder;
      return (
        (b.checkInAt ? new Date(b.checkInAt).getTime() : 0) -
        (a.checkInAt ? new Date(a.checkInAt).getTime() : 0)
      );
    });
    return isVirtualFlagFilter && take !== null ? sortedRows.slice(0, take) : sortedRows;
  }

  async exportExcel(
    query: AttendanceQueryDto,
    scopeEmployeeId?: string | null,
    branchIds?: string[],
    branchPeriod?: { from: Date; to: Date },
  ) {
    const records = await this.list(query, scopeEmployeeId, false, branchIds, branchPeriod, null);
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('LichSuChamCong');
    const columns = [
      { header: 'Ngày', key: 'date', width: 14 },
      { header: 'Mã nhân viên', key: 'employeeNo', width: 18 },
      { header: 'Nhân viên', key: 'employee', width: 28 },
      { header: 'Chi nhánh', key: 'branch', width: 24 },
      { header: 'Ca làm', key: 'schedule', width: 24 },
      { header: 'In1', key: 'in1', width: 14 },
      { header: 'Out1', key: 'out1', width: 14 },
      { header: 'In2', key: 'in2', width: 14 },
      { header: 'Out2', key: 'out2', width: 14 },
      { header: 'Tổng giờ', key: 'hours', width: 14 },
      { header: 'Đi muộn (phút)', key: 'late', width: 18 },
      { header: 'Phạt (đ)', key: 'penalty', width: 16 },
      { header: 'Thưởng (đ)', key: 'reward', width: 16 },
      { header: 'Trạng thái', key: 'status', width: 18 },
      { header: 'Phê duyệt', key: 'approval', width: 18 },
    ];
    sheet.columns = columns;
    const exportTimezone = await this.companyTimezone();
    sheet.addRows(
      records.map((record) => {
        const detail = 'totalMinutes' in record ? record : undefined;
        const date = isoDateInTimeZone(new Date(record.workDate), exportTimezone);
        const formatTime = (value?: Date | string | null) =>
          value
            ? new Date(value).toLocaleTimeString('en-GB', {
                timeZone: exportTimezone,
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hourCycle: 'h23',
              })
            : '';
        const statusLabels: Record<string, string> = {
          PRESENT: 'Có mặt',
          LATE: 'Đi muộn',
          NOT_ARRIVED: 'Chưa đến',
          ABSENT: 'Vắng mặt',
          LEAVE: 'Nghỉ phép',
          PERMIT: 'Nghỉ có phép',
          WRONG_SHIFT: 'Sai ca',
          FORGOT_CHECKOUT: 'Quên checkout',
        };
        const statusParts = [statusLabels[record.status] ?? record.status];
        for (const flag of record.statusFlags ?? []) {
          const flagLabel = statusLabels[flag] ?? flag;
          if (!statusParts.includes(flagLabel)) statusParts.push(flagLabel);
        }
        const approvalLabels: Record<string, string> = {
          PENDING: 'Chờ duyệt',
          NEEDS_MORE_INFO: 'Cần bổ sung',
          APPROVED: 'Đã duyệt',
          REJECTED: 'Từ chối',
        };
        return {
          date: `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`,
          employeeNo: record.employee?.employeeNo ?? '',
          employee: record.employee?.fullName ?? '',
          branch: record.attendanceBranchName ?? '',
          schedule: record.workScheduleName ?? '',
          in1: formatTime(record.sessions?.[0]?.checkInAt),
          out1: formatTime(record.sessions?.[0]?.checkOutAt),
          in2: formatTime(record.sessions?.[1]?.checkInAt),
          out2: formatTime(record.sessions?.[1]?.checkOutAt),
          hours:
            detail?.totalMinutes == null ? '' : Math.round((detail.totalMinutes / 60) * 10) / 10,
          late: detail?.lateMinutes ?? '',
          penalty:
            (detail?.latePenalty ?? 0) +
            (detail?.earlyLeavePenalty ?? 0) +
            (detail?.missingPunchPenalty ?? 0),
          reward: detail?.manualReward ?? 0,
          status: statusParts.join(' · '),
          approval: (() => {
            const approvalStatus = detail?.approvalDisplayStatus ?? detail?.approvalStatus;
            return approvalStatus ? (approvalLabels[approvalStatus] ?? approvalStatus) : '';
          })(),
        };
      }),
    );
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF5422A5' },
    };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  /** Detailed attendance audit view. Photo URLs are short-lived and never expose object keys. */
  async getDetail(
    id: string,
    scopeEmployeeId?: string | null,
    includeAuditPhotos = false,
    branchIds?: string[],
  ) {
    const record = await this.prisma.attendance.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            id: true,
            fullName: true,
            employeeNo: true,
            department: { select: { name: true } },
          },
        },
        sessions: {
          orderBy: { sequence: 'asc' },
          select: {
            id: true,
            sequence: true,
            checkInAt: true,
            checkOutAt: true,
            checkInLocationId: true,
            checkOutLocationId: true,
            checkInLat: true,
            checkInLng: true,
            checkOutLat: true,
            checkOutLng: true,
            checkInAccuracyMeters: true,
            checkOutAccuracyMeters: true,
            checkInDistanceMeters: true,
            checkOutDistanceMeters: true,
            checkInPhotoUrl: true,
            checkOutPhotoUrl: true,
            checkOutUpdateCount: true,
            source: true,
            editedById: true,
            editedAt: true,
          },
        },
      },
    });
    if (!record) throw new NotFoundException('Không tìm thấy bản ghi chấm công');
    if (scopeEmployeeId && record.employeeId !== scopeEmployeeId)
      throw new ForbiddenException('Không có quyền xem bản ghi chấm công này');
    if (branchIds) {
      const sessionLocationIds = record.sessions
        .flatMap((s) => [s.checkInLocationId, s.checkOutLocationId])
        .filter((locId): locId is string => Boolean(locId));
      const matchedSessionBranch = sessionLocationIds.length
        ? Boolean(
            await this.prisma.branchLocation.findFirst({
              where: {
                id: { in: sessionLocationIds },
                branchId: { in: branchIds },
              },
              select: { id: true },
            }),
          )
        : false;
      if (!matchedSessionBranch) {
        await this.assertEmployeeInBranches(record.employeeId, branchIds);
      }
    }

    const locationIds = record.sessions
      .flatMap((session) => [session.checkInLocationId, session.checkOutLocationId])
      .filter((id): id is string => Boolean(id));
    const locations = await this.prisma.branchLocation.findMany({
      where: { id: { in: locationIds } },
      select: { id: true, branch: { select: { name: true } } },
    });
    const locationById = new Map(locations.map((location) => [location.id, location.branch.name]));
    const [detailTimezone, detailResolvedDay] = await Promise.all([
      this.companyTimezone(),
      this.getEffectiveResolver().resolveSingle(record.employeeId, record.workDate),
    ]);
    const detailEffectiveSessions = detailResolvedDay.effective.sessions
      .filter((s): s is typeof s & { checkInAt: string } => Boolean(s.checkInAt))
      .map((s) => ({
        id: s.id ?? undefined,
        sequence: s.sequence,
        checkInAt: new Date(s.checkInAt),
        checkOutAt: s.checkOutAt ? new Date(s.checkOutAt) : null,
      }));
    const evaluatedFlags = evaluateAttendanceStatusFlags({
      workDate: record.workDate,
      status: detailResolvedDay.effective.status ?? record.status,
      hasApprovedLeave: detailResolvedDay.effective.hasApprovedLeave,
      schedule: detailResolvedDay.effective.schedule,
      sessions: detailEffectiveSessions,
      fallbackCheckInAt: detailResolvedDay.effective.checkInAt ?? record.checkInAt,
      fallbackCheckOutAt: detailResolvedDay.effective.checkOutAt ?? record.checkOutAt,
      timezone: detailTimezone,
      now: new Date(),
    });
    const sessions = await Promise.all(
      record.sessions.map(
        async (
          { checkInPhotoUrl, checkOutPhotoUrl, checkInLocationId, checkOutLocationId, ...session },
          idx,
        ) => {
          const effectiveInKey = checkInPhotoUrl ?? (idx === 0 ? record.checkInPhotoUrl : null);
          const effectiveOutKey =
            checkOutPhotoUrl ??
            (idx === record.sessions.length - 1 ? record.checkOutPhotoUrl : null);
          return {
            ...session,
            checkInLocationId,
            checkOutLocationId,
            checkInLocation: checkInLocationId
              ? (locationById.get(checkInLocationId) ?? null)
              : null,
            checkOutLocation: checkOutLocationId
              ? (locationById.get(checkOutLocationId) ?? null)
              : null,
            attendanceBranchName:
              [
                ...new Set(
                  [
                    checkInLocationId ? locationById.get(checkInLocationId) : null,
                    checkOutLocationId ? locationById.get(checkOutLocationId) : null,
                  ].filter((name): name is string => Boolean(name)),
                ),
              ].join(', ') || null,
            checkInPhoto:
              includeAuditPhotos && effectiveInKey
                ? await this.storage.presignedDownload(effectiveInKey)
                : null,
            checkOutPhoto:
              includeAuditPhotos && effectiveOutKey
                ? await this.storage.presignedDownload(effectiveOutKey)
                : null,
            matchedShiftSequence: evaluatedFlags.sessions[idx]?.matchedShiftSequence ?? null,
            matchedShiftStartTime: evaluatedFlags.sessions[idx]?.matchedShiftStartTime ?? null,
            matchedShiftEndTime: evaluatedFlags.sessions[idx]?.matchedShiftEndTime ?? null,
            isWrongShift: evaluatedFlags.sessions[idx]?.isWrongShift ?? false,
            wrongShiftDeviationMinutes:
              evaluatedFlags.sessions[idx]?.wrongShiftDeviationMinutes ?? null,
            isForgotCheckout: evaluatedFlags.sessions[idx]?.isForgotCheckout ?? false,
          };
        },
      ),
    );
    const latestCorrection = await this.prisma.attendanceCorrectionRequest.findFirst({
      where: { attendanceId: id },
      select: { status: true },
      orderBy: { updatedAt: 'desc' },
    });
    const {
      checkInPhotoUrl: rawRecordCheckInKey,
      checkOutPhotoUrl: rawRecordCheckOutKey,
      ...safe
    } = record;
    const topLevelCheckInPhoto =
      sessions[0]?.checkInPhoto ??
      (includeAuditPhotos && rawRecordCheckInKey
        ? await this.storage.presignedDownload(rawRecordCheckInKey)
        : null);
    const topLevelCheckOutPhoto =
      [...sessions].reverse().find((s) => Boolean(s.checkOutPhoto))?.checkOutPhoto ??
      (includeAuditPhotos && rawRecordCheckOutKey
        ? await this.storage.presignedDownload(rawRecordCheckOutKey)
        : null);
    const approvalUpdate = (record.approvalUpdate ?? {}) as unknown as AttendanceApprovalUpdate;
    const approvalReasons =
      approvalUpdate.items?.map((item) => item.type) ??
      (record.exceptionType ? [record.exceptionType] : []);
    const missedPunchItem = approvalUpdate.items?.find((item) => item.type === 'MISSED_PUNCH');
    const missingPunchPolicy = approvalReasons.includes('MISSED_PUNCH')
      ? await this.resolvePolicyForEmployee(record.employeeId)
      : null;
    const attendanceBranchName = [
      ...new Set(
        sessions
          .flatMap((session) => [session.checkInLocation, session.checkOutLocation])
          .filter((name): name is string => Boolean(name)),
      ),
    ].join(', ');
    const detailDeviceSecurity = extractDeviceSecurity(record.deviceInfo);
    return {
      ...safe,
      isRootedDevice: detailDeviceSecurity.isRooted,
      isEmulatorDevice: detailDeviceSecurity.isEmulator,
      rootSignals: detailDeviceSecurity.rootSignals,
      actual: detailResolvedDay.actual,
      effective: detailResolvedDay.effective,
      appliedSources: detailResolvedDay.appliedSources,
      checkInPhoto: topLevelCheckInPhoto,
      checkOutPhoto: topLevelCheckOutPhoto,
      attendanceBranchName:
        detailResolvedDay.effective.attendanceBranchName || attendanceBranchName || null,
      workScheduleName:
        detailResolvedDay.effective.schedule?.name ??
        (record.approvalStatus === 'APPROVED' ? record.manualWorkScheduleName : null) ??
        null,
      approvalReasons,
      approvalItems:
        approvalUpdate.items ??
        (record.exceptionType
          ? [{ type: record.exceptionType, decision: 'PENDING' as const }]
          : []),
      manualReward: approvalUpdate.manualReward ?? null,
      manualScheduleTimes: approvalUpdate.manualScheduleTimes ?? null,
      ...(approvalUpdate.manualLatePenalty !== undefined
        ? { latePenalty: approvalUpdate.manualLatePenalty }
        : {}),
      missingPunchPenalty: approvalReasons.includes('MISSED_PUNCH')
        ? Number(
            missedPunchItem?.missingPunchPenalty ?? missingPunchPolicy?.missingPunchPenalty ?? 0,
          )
        : null,
      approvalEvidencePhotos: await Promise.all(
        record.approvalEvidencePhotoUrls.map((key) => this.storage.presignedDownload(key)),
      ),
      isWrongShift: evaluatedFlags.isWrongShift,
      isForgotCheckout: evaluatedFlags.isForgotCheckout,
      wrongShiftMinutes: evaluatedFlags.wrongShiftMinutes,
      statusFlags: evaluatedFlags.statusFlags,
      sessions,
      approvalDisplayStatus:
        latestCorrection?.status ??
        (record.approvalRequestNote ? (approvalUpdate.reviewState ?? record.approvalStatus) : null),
    };
  }

  /** Status breakdown for a single day (defaults to today) using EffectiveAttendanceResolver. */
  async summary(dateStr?: string) {
    const timezone = await this.companyTimezone();
    const workDate = dateStr
      ? workDateFromIsoDate(dateStr)
      : workDateInTimeZone(new Date(), timezone);
    const activeEmployees =
      typeof this.prisma.employee?.findMany === 'function'
        ? await this.prisma.employee.findMany({
            where: { deletedAt: null },
            select: { id: true },
          })
        : [];
    const totalActive =
      activeEmployees.length > 0
        ? activeEmployees.length
        : await this.prisma.employee.count({ where: { deletedAt: null } });

    const counts: Record<string, number> = {
      PRESENT: 0,
      LATE: 0,
      LEAVE: 0,
      PERMIT: 0,
      ABSENT: 0,
    };

    if (activeEmployees.length > 0) {
      const resolvedMap = await this.getEffectiveResolver().resolveBatch({
        employeeIds: activeEmployees.map((e) => e.id),
        startDate: workDate,
        endDate: workDate,
        timezone,
      });
      for (const day of resolvedMap.values()) {
        const effStatus = day.effective.hasApprovedLeave
          ? 'LEAVE'
          : day.effective.status && day.effective.status in counts
            ? day.effective.status
            : 'ABSENT';
        counts[effStatus] = (counts[effStatus] ?? 0) + 1;
      }
    } else if (typeof this.prisma.attendance?.groupBy === 'function') {
      const grouped = await this.prisma.attendance.groupBy({
        by: ['status'],
        where: { workDate },
        _count: { _all: true },
      });
      for (const g of grouped) counts[g.status] = g._count._all;
      const recorded = Object.values(counts).reduce((a, b) => a + b, 0);
      counts.ABSENT = Math.max(counts.ABSENT, totalActive - recorded);
    }

    return { date: isoDateInTimeZone(workDate, 'UTC'), totalActive, counts };
  }

  /** Personal month-to-date attendance stats for the self-service dashboard. */
  async myMonthSummary(employeeId: string) {
    const now = new Date();
    const timezone = await this.companyTimezone();
    const monthStart = monthStartInTimeZone(now, timezone);
    const workDate = workDateInTimeZone(now, timezone);

    const resolvedMonth = await this.getEffectiveResolver().resolveBatch({
      employeeIds: [employeeId],
      startDate: monthStart,
      endDate: workDate,
      timezone,
      now,
    });
    const counts: Record<string, number> = {
      PRESENT: 0,
      LATE: 0,
      LEAVE: 0,
      PERMIT: 0,
      ABSENT: 0,
    };
    let resolvedAny = false;
    for (const day of resolvedMonth.values()) {
      if (day.effective.hasApprovedLeave) {
        counts.LEAVE += 1;
        resolvedAny = true;
      } else if (day.effective.sessions.length > 0) {
        const st = day.effective.status === 'LATE' ? 'LATE' : 'PRESENT';
        counts[st] += 1;
        resolvedAny = true;
      } else if (day.actual.attendanceId && day.actual.status && day.actual.status in counts) {
        counts[day.actual.status] += 1;
        resolvedAny = true;
      }
    }
    if (!resolvedAny && typeof this.prisma.attendance?.groupBy === 'function') {
      const grouped = await this.prisma.attendance.groupBy({
        by: ['status'],
        where: { employeeId, workDate: { gte: monthStart } },
        _count: { _all: true },
      });
      for (const g of grouped) counts[g.status] = g._count._all;
    }

    const today = await this.prisma.attendance.findUnique({
      where: { employeeId_workDate: { employeeId, workDate } },
      select: {
        id: true,
        workDate: true,
        checkInAt: true,
        checkOutAt: true,
        status: true,
        approvalStatus: true,
        approvalRequestNote: true,
        approvalUpdate: true,
        manualWorkScheduleId: true,
        sessions: {
          select: {
            sequence: true,
            checkInAt: true,
            checkOutAt: true,
            checkOutUpdateCount: true,
            source: true,
            editedById: true,
            editedAt: true,
          },
          orderBy: { sequence: 'asc' },
        },
      },
    });
    const enrolled = (await this.prisma.faceProfile.count({ where: { employeeId } })) > 0;
    const todayIso = isoDateInTimeZone(workDate, 'UTC');
    const todayResolved =
      resolvedMonth.get(`${employeeId}:${todayIso}`) ??
      (await this.getEffectiveResolver().resolveSingle(employeeId, workDate, { timezone, now }));

    const latestCorrection = today
      ? await this.prisma.attendanceCorrectionRequest.findFirst({
          where: { attendanceId: today.id },
          select: { status: true },
          orderBy: { updatedAt: 'desc' },
        })
      : null;
    const todayEffectiveSessions = todayResolved.effective.sessions
      .filter((s): s is typeof s & { checkInAt: string } => Boolean(s.checkInAt))
      .map((s) => ({
        id: s.id ?? undefined,
        sequence: s.sequence,
        checkInAt: new Date(s.checkInAt),
        checkOutAt: s.checkOutAt ? new Date(s.checkOutAt) : null,
      }));
    const todayFlags =
      today || todayResolved.effective.hasApprovedOverlay
        ? evaluateAttendanceStatusFlags({
            workDate: today?.workDate ?? workDate,
            status: todayResolved.effective.status ?? today?.status ?? null,
            hasApprovedLeave: todayResolved.effective.hasApprovedLeave,
            schedule: todayResolved.effective.schedule,
            sessions: todayEffectiveSessions,
            fallbackCheckInAt: todayResolved.effective.checkInAt ?? today?.checkInAt ?? null,
            fallbackCheckOutAt: todayResolved.effective.checkOutAt ?? today?.checkOutAt ?? null,
            timezone,
            now,
          })
        : null;
    return {
      counts,
      today:
        today || todayResolved.effective.hasApprovedOverlay
          ? {
              id: today?.id ?? null,
              checkInAt: today?.checkInAt ?? null,
              checkOutAt: today?.checkOutAt ?? null,
              status: todayResolved.effective.status ?? today?.status ?? 'ABSENT',
              approvalStatus: today?.approvalStatus ?? 'APPROVED',
              approvalRequestNote: today?.approvalRequestNote ?? null,
              actual: todayResolved.actual,
              effective: todayResolved.effective,
              appliedSources: todayResolved.appliedSources,
              isWrongShift: todayFlags?.isWrongShift ?? false,
              isForgotCheckout: todayFlags?.isForgotCheckout ?? false,
              wrongShiftMinutes: todayFlags?.wrongShiftMinutes ?? null,
              statusFlags: todayFlags?.statusFlags ?? [],
              sessions: (today?.sessions ?? []).map((session, idx) => ({
                ...session,
                matchedShiftSequence: todayFlags?.sessions[idx]?.matchedShiftSequence ?? null,
                matchedShiftStartTime: todayFlags?.sessions[idx]?.matchedShiftStartTime ?? null,
                matchedShiftEndTime: todayFlags?.sessions[idx]?.matchedShiftEndTime ?? null,
                isWrongShift: todayFlags?.sessions[idx]?.isWrongShift ?? false,
                wrongShiftDeviationMinutes:
                  todayFlags?.sessions[idx]?.wrongShiftDeviationMinutes ?? null,
                isForgotCheckout: todayFlags?.sessions[idx]?.isForgotCheckout ?? false,
              })),
              approvalDisplayStatus:
                latestCorrection?.status ??
                (today?.approvalRequestNote ? today.approvalStatus : null),
            }
          : null,
      enrolled,
    };
  }

  /** Active attendance locations the employee may use today; safe for mobile preflight. */
  async eligibleLocations(employeeId: string) {
    const [employee, allLocations] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { primaryBranchId: true },
      }),
      this.prisma.branchLocation.findMany({
        where: { isActive: true, branch: { isActive: true } },
        include: { branch: { select: { id: true, name: true } } },
      }),
    ]);
    return allLocations.map((location) => ({
      id: location.id,
      name: location.name,
      branchName: location.branch.name,
      branchId: location.branchId,
      isPrimaryBranch: location.branchId === employee?.primaryBranchId,
      latitude: location.latitude,
      longitude: location.longitude,
      radiusMeters: location.radiusMeters,
      allowRemote: false,
    }));
  }

  // ---- internals ----

  /** Keep the day summary aligned with the first in and latest out of its two sessions. */
  private async synchronizeAttendanceFromSessions(
    tx: Prisma.TransactionClient,
    attendanceId: string,
  ) {
    const attendance = await tx.attendance.findUniqueOrThrow({
      where: { id: attendanceId },
      select: {
        employeeId: true,
        workDate: true,
        manualWorkScheduleId: true,
      },
    });
    const sessions = await tx.attendanceSession.findMany({
      where: { attendanceId },
      orderBy: { sequence: 'asc' },
    });
    const first = sessions[0];
    const latestOut = [...sessions].reverse().find((session) => session.checkOutAt);
    const schedule = attendance.manualWorkScheduleId
      ? await tx.workSchedule.findUnique({
          where: { id: attendance.manualWorkScheduleId },
          select: { startTime: true },
        })
      : (await this.scheduleResolver.resolve(attendance.employeeId, attendance.workDate))
          ?.workSchedule;
    const [timezone, policy] = await Promise.all([
      this.companyTimezone(),
      this.resolvePolicyForEmployee(attendance.employeeId),
    ]);
    const startTime = schedule?.startTime;
    const [startHour, startMinute] = startTime?.split(':').map(Number) ?? [];
    const perShiftGrace = policy.graceMode === 'PER_SHIFT' ? policy.lateGraceMinutesPerShift : 0;
    const isLate = Boolean(
      first &&
        startTime &&
        minutesInTimeZone(first.checkInAt, timezone) > startHour * 60 + startMinute + perShiftGrace,
    );
    await tx.attendance.update({
      where: { id: attendanceId },
      data: {
        checkInAt: first?.checkInAt ?? null,
        checkInLat: first?.checkInLat ?? null,
        checkInLng: first?.checkInLng ?? null,
        checkInLocationId: first?.checkInLocationId ?? null,
        checkInAccuracyMeters: first?.checkInAccuracyMeters ?? null,
        checkInDistanceMeters: first?.checkInDistanceMeters ?? null,
        checkInPhotoUrl: first?.checkInPhotoUrl ?? null,
        checkOutAt: latestOut?.checkOutAt ?? null,
        checkOutLat: latestOut?.checkOutLat ?? null,
        checkOutLng: latestOut?.checkOutLng ?? null,
        checkOutLocationId: latestOut?.checkOutLocationId ?? null,
        checkOutAccuracyMeters: latestOut?.checkOutAccuracyMeters ?? null,
        checkOutDistanceMeters: latestOut?.checkOutDistanceMeters ?? null,
        checkOutPhotoUrl: latestOut?.checkOutPhotoUrl ?? null,
        status: first ? (isLate ? 'LATE' : 'PRESENT') : 'ABSENT',
      },
    });
  }

  /** Match the probe embedding against the employee's enrolled profiles. */
  private async verify(dto: CheckDto, appliesTo: AttendanceIncidentAppliesToDtoValue = 'CHECK_IN') {
    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, deletedAt: null },
      select: { id: true, fullName: true },
    });
    if (!employee) throw new NotFoundException('Không tìm thấy nhân viên');

    const enrolled = await this.face.loadEmbeddings(employee.id);
    if (!enrolled.length) throw new BadRequestException('Nhân viên chưa đăng ký khuôn mặt');

    let probeEmbedding = dto.embedding;
    const has512Enrolled = enrolled.some((e) => e.length === 512);

    if (this.arcface && dto.photo && (has512Enrolled || !probeEmbedding?.length)) {
      try {
        const extracted = await this.arcface.extractFromImage(dto.photo, {
          minScore: 0.45,
        });
        probeEmbedding = extracted.embedding;
      } catch (err) {
        const message =
          err instanceof BadRequestException
            ? err.message
            : 'Không nhận diện được khuôn mặt rõ nét trong ảnh chụp';
        const incident = await this.safeRecordServerIncident(employee.id, {
          incidentType: 'FACE_UNRECOGNIZED',
          appliesTo,
          attemptKey: dto.attemptKey,
          errorMessage: message,
        });
        throw new UnauthorizedException({
          statusCode: 401,
          message,
          error: 'Unauthorized',
          ...(incident ? { incident } : {}),
        });
      }
    }

    if (!probeEmbedding?.length)
      throw new BadRequestException('Thiếu ảnh hoặc dữ liệu khuôn mặt để xác minh');

    const compatibleEnrolled = enrolled.filter((e) => e.length === probeEmbedding!.length);
    if (!compatibleEnrolled.length) {
      throw new BadRequestException(
        'Dữ liệu khuôn mặt cũ cần cập nhật sang chuẩn mới. Vui lòng đăng ký lại khuôn mặt chấm công.',
      );
    }

    const dist = minDistance(probeEmbedding, compatibleEnrolled);
    const setting = await this.prisma.companySetting.findUnique({
      where: { id: 'default' },
      select: { faceMatchThreshold: true },
    });
    if (dist > (setting?.faceMatchThreshold ?? this.fallbackFaceMatchThreshold)) {
      const message = 'Không nhận diện được khuôn mặt';
      const incident = await this.safeRecordServerIncident(employee.id, {
        incidentType: 'FACE_UNRECOGNIZED',
        appliesTo,
        attemptKey: dto.attemptKey,
        errorMessage: message,
      });
      throw new UnauthorizedException({
        statusCode: 401,
        message,
        error: 'Unauthorized',
        ...(incident ? { incident } : {}),
      });
    }

    return {
      employee,
      matchScore: Number(distanceToConfidence(dist).toFixed(4)),
    };
  }

  private async employeeForManualReview(employeeId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      select: { id: true, fullName: true },
    });
    if (!employee) throw new NotFoundException('Không tìm thấy nhân viên');
    return { employee, matchScore: null };
  }

  private async faceRecognitionEnabled() {
    const setting = await this.prisma.companySetting.findUnique({
      where: { id: 'default' },
      select: { faceRecognitionEnabled: true },
    });
    return setting?.faceRecognitionEnabled ?? true;
  }

  private async hasApprovedLeaveOnDate(employeeId: string, workDate: Date): Promise<boolean> {
    if (typeof this.prisma.leaveRequest?.findFirst !== 'function') {
      return false;
    }
    const approved = await this.prisma.leaveRequest.findFirst({
      where: {
        employeeId,
        status: 'APPROVED',
        startDate: { lte: workDate },
        endDate: { gte: workDate },
      },
      select: { id: true },
    });
    return Boolean(approved);
  }

  private async resolveEffectiveScheduleForRecord(
    employeeId: string,
    workDate: Date,
    record?: {
      approvalStatus?: string | null;
      approvalUpdate?: unknown;
      manualWorkScheduleId?: string | null;
    } | null,
  ): Promise<ShiftScheduleInput | null> {
    const approvalUpdate = (record?.approvalUpdate ?? {}) as unknown as AttendanceApprovalUpdate;
    if (
      record?.approvalStatus === 'APPROVED' &&
      approvalUpdate.manualScheduleTimes?.startTime &&
      approvalUpdate.manualScheduleTimes?.endTime
    ) {
      return {
        startTime: approvalUpdate.manualScheduleTimes.startTime,
        endTime: approvalUpdate.manualScheduleTimes.endTime,
        secondStartTime: approvalUpdate.manualScheduleTimes.secondStartTime ?? null,
        secondEndTime: approvalUpdate.manualScheduleTimes.secondEndTime ?? null,
      };
    }
    if (
      record?.manualWorkScheduleId &&
      typeof this.prisma.workSchedule?.findUnique === 'function'
    ) {
      const manualSchedule = await this.prisma.workSchedule.findUnique({
        where: { id: record.manualWorkScheduleId },
        select: {
          startTime: true,
          endTime: true,
          secondStartTime: true,
          secondEndTime: true,
        },
      });
      if (manualSchedule) return manualSchedule;
    }
    if (typeof this.scheduleResolver?.resolve !== 'function') {
      return null;
    }
    const resolved = await this.scheduleResolver.resolve(employeeId, workDate, {
      respectGeneratedRosterMonth: true,
    });
    return resolved?.workSchedule ?? null;
  }

  private async deriveStatus(
    employeeId: string,
    workDate: Date,
    at: Date,
    timezone: string,
  ): Promise<'PRESENT' | 'LATE'> {
    const [resolved, policy] = await Promise.all([
      this.scheduleResolver.resolve(employeeId, workDate),
      this.resolvePolicyForEmployee(employeeId),
    ]);
    if (!resolved) return 'PRESENT';

    const perShiftGrace = policy.graceMode === 'PER_SHIFT' ? policy.lateGraceMinutesPerShift : 0;
    const segments = resolveShiftSegmentsForWorkDate(workDate, resolved.workSchedule, timezone);
    if (segments.length > 0) {
      const matched = matchSessionsToShiftSegments(
        [{ sequence: 1, checkInAt: at, checkOutAt: null }],
        segments,
      )[0];
      if (matched?.segment) {
        return at.getTime() <= matched.segment.startAt.getTime() + perShiftGrace * 60_000
          ? 'PRESENT'
          : 'LATE';
      }
    }

    const [h, m] = resolved.workSchedule.startTime.split(':').map(Number);
    const deadline = h * 60 + m + perShiftGrace;
    const arrived = minutesInTimeZone(at, timezone);
    return arrived <= deadline ? 'PRESENT' : 'LATE';
  }

  private async loadEmploymentTypePolicies(): Promise<
    Map<'FULL_TIME' | 'PART_TIME', ResolvedEmploymentTypePolicy>
  > {
    const map = new Map<'FULL_TIME' | 'PART_TIME', ResolvedEmploymentTypePolicy>();
    if (typeof this.prisma.employmentTypePolicy?.findMany !== 'function') {
      return map;
    }
    const rows = await this.prisma.employmentTypePolicy.findMany();
    for (const row of rows as Array<Record<string, unknown>>) {
      const serialized = serializeEmploymentTypePolicyRecord(row);
      map.set(serialized.employmentType, serialized);
    }
    return map;
  }

  private async resolvePolicyForEmployee(
    employeeId: string,
  ): Promise<ResolvedEmploymentTypePolicy> {
    const [employee, setting, policyMap] = await Promise.all([
      typeof this.prisma.employee?.findUnique === 'function'
        ? this.prisma.employee.findUnique({
            where: { id: employeeId },
            select: { employmentType: true },
          })
        : Promise.resolve(null),
      typeof this.prisma.companySetting?.findUnique === 'function'
        ? this.prisma.companySetting.findUnique({
            where: { id: 'default' },
            select: {
              workUnitMode: true,
              latePenaltyPerMinute: true,
              missingPunchPenalty: true,
              overtimeTriggerMinutes: true,
            },
          })
        : Promise.resolve(null),
      this.loadEmploymentTypePolicies(),
    ]);
    const employmentType: 'FULL_TIME' | 'PART_TIME' =
      employee?.employmentType === 'PART_TIME' ? 'PART_TIME' : 'FULL_TIME';
    return policyMap.get(employmentType) ?? defaultEmploymentTypePolicy(employmentType, setting);
  }

  private async assertWorkDateIsEditable(workDate: Date) {
    if (typeof this.prisma.timesheetPeriod?.findMany !== 'function') return;
    const lockedPeriods = await this.prisma.timesheetPeriod.findMany({
      where: { status: 'LOCKED' },
      select: { startDate: true, endDate: true },
    });
    if (
      lockedPeriods.some((period) => period.startDate <= workDate && period.endDate >= workDate)
    ) {
      throw new ConflictException('Kỳ công đã khóa; không thể chỉnh sửa ngày công này');
    }
  }

  private async companyTimezone() {
    const setting = await this.prisma.companySetting.findUnique({
      where: { id: 'default' },
      select: { timezone: true },
    });
    return resolveSafeTimezone(setting?.timezone);
  }

  private async companyAttendanceIncidentThreshold(): Promise<number> {
    if (typeof this.prisma.companySetting?.findUnique !== 'function') {
      return ATTENDANCE_INCIDENT_THRESHOLD;
    }
    try {
      const setting = await this.prisma.companySetting.findUnique({
        where: { id: 'default' },
        select: { attendanceIncidentThreshold: true },
      });
      const value = setting?.attendanceIncidentThreshold;
      if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 20) {
        return value;
      }
    } catch {
      // Fallback to default threshold when running under legacy mocks.
    }
    return ATTENDANCE_INCIDENT_THRESHOLD;
  }

  private async companyRetroactiveApprovalMaxDays(): Promise<number> {
    if (typeof this.prisma.companySetting?.findUnique !== 'function') {
      return 0;
    }
    try {
      const setting = await this.prisma.companySetting.findUnique({
        where: { id: 'default' },
        select: { retroactiveApprovalMaxDays: true },
      });
      const value = setting?.retroactiveApprovalMaxDays;
      if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 365) {
        return value;
      }
    } catch {
      // Fallback to unlimited (0) when running under legacy mocks.
    }
    return 0;
  }

  private async assertRetroactiveApprovalWindow(
    workDate: Date,
    options?: { bypassLimit?: boolean; now?: Date },
  ): Promise<void> {
    if (options?.bypassLimit) return;
    const maxDays = await this.companyRetroactiveApprovalMaxDays();
    if (maxDays <= 0) return;

    const timezone = await this.companyTimezone();
    const todayIso = isoDateInTimeZone(options?.now ?? new Date(), timezone);
    const workDateIso = workDate.toISOString().slice(0, 10);
    if (workDateIso >= todayIso) return;

    const todayUtcMs = workDateFromIsoDate(todayIso).getTime();
    const workDateUtcMs = workDateFromIsoDate(workDateIso).getTime();
    const daysAgo = Math.round((todayUtcMs - workDateUtcMs) / 86_400_000);
    if (daysAgo > maxDays) {
      throw new BadRequestException(
        `Đã quá thời hạn cho phép gửi đơn bổ sung/chỉnh công quá khứ (tối đa ${maxDays} ngày)`,
      );
    }
  }

  private async livenessPolicy(): Promise<LivenessPolicy> {
    const setting = await this.prisma.companySetting.findUnique({
      where: { id: 'default' },
      select: { livenessMode: true },
    });
    return this.normalizedLivenessPolicy(setting?.livenessMode);
  }

  private normalizedLivenessPolicy(policy?: string | null): LivenessPolicy {
    if (policy === 'BLINK') return 'TURN_HEAD';
    return policy === 'NONE' ||
      policy === 'TURN_HEAD' ||
      policy === 'SMILE' ||
      policy === 'NOD' ||
      policy === 'RANDOM'
      ? policy
      : 'RANDOM';
  }

  private signLivenessPayload(payload: string) {
    const secret = process.env.LIVENESS_CHALLENGE_SECRET ?? process.env.JWT_ACCESS_SECRET;
    if (!secret) throw new BadRequestException('Thiếu khóa bảo mật xác minh sống');
    return createHmac('sha256', secret).update(payload).digest('base64url');
  }

  private async assertLiveness(
    dto: Pick<CheckDto, 'livenessPassed' | 'livenessChallenge' | 'livenessToken' | 'attemptKey'>,
    policy: LivenessPolicy,
    actorId: string,
    employeeId?: string,
    appliesTo: AttendanceIncidentAppliesToDtoValue = 'CHECK_IN',
  ) {
    if (policy === 'NONE') return;
    const failLiveness = async (message: string): Promise<never> => {
      const incident = employeeId
        ? await this.safeRecordServerIncident(employeeId, {
            incidentType: 'FACE_UNRECOGNIZED',
            appliesTo,
            attemptKey: dto.attemptKey,
            errorMessage: message,
          })
        : null;
      throw new BadRequestException({
        statusCode: 400,
        message,
        error: 'Bad Request',
        ...(incident ? { incident } : {}),
      });
    };
    if (!dto.livenessPassed) return failLiveness('Xác minh sống chưa đạt yêu cầu');
    if (!dto.livenessToken || !dto.livenessChallenge)
      return failLiveness('Thiếu thử thách xác minh sống');
    const [encodedPayload, signature] = dto.livenessToken.split('.');
    if (!encodedPayload || !signature) return failLiveness('Thử thách xác minh sống không hợp lệ');
    const payload = Buffer.from(encodedPayload, 'base64url').toString('utf8');
    const expectedSignature = this.signLivenessPayload(payload);
    const received = Buffer.from(signature);
    const expected = Buffer.from(expectedSignature);
    if (received.length !== expected.length || !timingSafeEqual(received, expected))
      return failLiveness('Thử thách xác minh sống không hợp lệ');
    const [tokenActorId, tokenChallenge, expiresAtRaw, nonce] = payload.split(':');
    const expiresAt = Number(expiresAtRaw);
    if (
      !tokenActorId ||
      !nonce ||
      tokenActorId !== actorId ||
      !Number.isFinite(expiresAt) ||
      expiresAt < Date.now()
    )
      return failLiveness('Thử thách xác minh sống đã hết hạn');
    for (const [usedNonce, usedUntil] of this.usedLivenessNonces) {
      if (usedUntil < Date.now()) this.usedLivenessNonces.delete(usedNonce);
    }
    if (this.usedLivenessNonces.has(nonce))
      return failLiveness('Thử thách xác minh sống đã được sử dụng');
    if (tokenChallenge !== dto.livenessChallenge)
      return failLiveness('Kết quả xác minh sống không khớp thử thách');
    const isAllowed =
      (policy === 'RANDOM' &&
        ['TURN_LEFT', 'TURN_RIGHT', 'SMILE', 'NOD'].includes(tokenChallenge)) ||
      (policy === 'SMILE' && tokenChallenge === 'SMILE') ||
      (policy === 'NOD' && tokenChallenge === 'NOD') ||
      (policy === 'TURN_HEAD' && ['TURN_LEFT', 'TURN_RIGHT'].includes(tokenChallenge));
    if (!isAllowed) return failLiveness('Thử thách xác minh sống không đúng chính sách');
    this.usedLivenessNonces.set(nonce, expiresAt);
  }

  private async activeAssignments(employeeId: string, workDate: Date) {
    const assignments = await this.prisma.employeeBranchAssignment.findMany({
      where: {
        employeeId,
        effectiveFrom: { lte: workDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: workDate } }],
      },
      include: {
        branch: { include: { locations: { where: { isActive: true } } } },
      },
    });
    if (assignments.length) return assignments;
    const branches = await this.prisma.branch.findMany({
      where: { isActive: true },
      include: { locations: { where: { isActive: true } } },
    });
    return branches.map((branch) => ({
      employeeId,
      branchId: branch.id,
      allowRemote: false,
      branch,
    }));
  }

  private async overtimeEligibility(employeeId: string, workDate: Date, checkOutAt: Date) {
    const [resolved, policy, timezone] = await Promise.all([
      this.scheduleResolver.resolve(employeeId, workDate),
      this.resolvePolicyForEmployee(employeeId),
      this.companyTimezone(),
    ]);
    if (!resolved) return { canRequest: false, eligibleMinutes: 0 };
    const endTime = resolved.workSchedule.secondEndTime ?? resolved.workSchedule.endTime;
    const [hours, minutes] = endTime.split(':').map(Number);
    const excess = Math.max(0, minutesInTimeZone(checkOutAt, timezone) - (hours * 60 + minutes));
    const trigger = policy.overtimeTriggerMinutes;
    return {
      canRequest: excess >= trigger,
      eligibleMinutes: excess,
      triggerMinutes: trigger,
    };
  }

  private async resolveGeofence(
    employeeId: string,
    dto: CheckDto,
    appliesTo: AttendanceIncidentAppliesToDtoValue = 'CHECK_IN',
  ) {
    if (dto.lat === undefined || dto.lng === undefined) {
      const message = 'Cần bật định vị GPS để chấm công';
      const incident = await this.safeRecordServerIncident(employeeId, {
        incidentType: 'GPS_UNAVAILABLE',
        appliesTo,
        attemptKey: dto.attemptKey,
        errorMessage: message,
      });
      throw new BadRequestException({
        statusCode: 400,
        message,
        error: 'Bad Request',
        ...(incident ? { incident } : {}),
      });
    }
    if (dto.accuracyMeters !== undefined && dto.accuracyMeters! > 200) {
      const message = 'Độ chính xác GPS quá thấp, vui lòng di chuyển ra nơi thoáng hơn';
      const incident = await this.safeRecordServerIncident(employeeId, {
        incidentType: 'GPS_UNAVAILABLE',
        appliesTo,
        attemptKey: dto.attemptKey,
        errorMessage: message,
      });
      throw new BadRequestException({
        statusCode: 400,
        message,
        error: 'Bad Request',
        ...(incident ? { incident } : {}),
      });
    }

    const [employee, locations] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { primaryBranchId: true },
      }),
      this.prisma.branchLocation.findMany({
        where: { isActive: true, branch: { isActive: true } },
        include: { branch: { select: { id: true, name: true } } },
      }),
    ]);
    if (!locations.length) {
      const message = 'Chưa có điểm chấm công đang hoạt động';
      const incident = await this.safeRecordServerIncident(employeeId, {
        incidentType: 'GPS_UNAVAILABLE',
        appliesTo,
        attemptKey: dto.attemptKey,
        errorMessage: message,
      });
      throw new ForbiddenException({
        statusCode: 403,
        message,
        error: 'Forbidden',
        ...(incident ? { incident } : {}),
      });
    }

    let nearest: (typeof locations)[number] | undefined;
    let nearestDistance = Number.POSITIVE_INFINITY;
    let primaryMatch: (typeof locations)[number] | undefined;
    let primaryDistance = Number.POSITIVE_INFINITY;
    let otherMatch: (typeof locations)[number] | undefined;
    let otherDistance = Number.POSITIVE_INFINITY;

    for (const location of locations) {
      const distanceMeters = haversineMeters(
        dto.lat,
        dto.lng,
        location.latitude,
        location.longitude,
      );
      if (distanceMeters < nearestDistance) {
        nearest = location;
        nearestDistance = distanceMeters;
      }
      if (distanceMeters > location.radiusMeters) continue;

      if (location.branchId === employee?.primaryBranchId) {
        if (distanceMeters < primaryDistance) {
          primaryMatch = location;
          primaryDistance = distanceMeters;
        }
      } else if (distanceMeters < otherDistance) {
        otherMatch = location;
        otherDistance = distanceMeters;
      }
    }

    const selected = primaryMatch ?? otherMatch ?? nearest;
    const distanceMeters = primaryMatch
      ? primaryDistance
      : otherMatch
        ? otherDistance
        : nearestDistance;
    if (!selected || distanceMeters > selected.radiusMeters) {
      const roundedDist = Math.round(distanceMeters);
      const message = `Ngoài phạm vi điểm chấm công gần nhất (${roundedDist} m)`;
      const incident = await this.safeRecordServerIncident(
        employeeId,
        {
          incidentType: 'OUTSIDE_GEOFENCE',
          appliesTo,
          attemptKey: dto.attemptKey,
          branchId: selected?.branchId,
          branchLocationId: selected?.id,
          distanceMeters: Number.isFinite(distanceMeters)
            ? Number(distanceMeters.toFixed(1))
            : undefined,
          radiusMeters: selected?.radiusMeters,
          errorMessage: message,
        },
        {
          locationName: selected?.name ?? null,
          branchName: selected?.branch?.name ?? null,
        },
      );
      throw new ForbiddenException({
        statusCode: 403,
        message,
        error: 'Forbidden',
        ...(incident ? { incident } : {}),
      });
    }
    return {
      locationId: selected.id,
      distanceMeters: Number(distanceMeters.toFixed(1)),
      reason: 'IN_GEOFENCE',
    };
  }

  /** Deletes images after the company retention period; object keys never leave this service. */
  private async purgeExpiredAuditPhotos() {
    const setting = await this.prisma.companySetting.findUnique({
      where: { id: 'default' },
      select: { auditRetentionDays: true },
    });
    const cutoff = new Date();
    cutoff.setUTCDate(cutoff.getUTCDate() - (setting?.auditRetentionDays ?? 90));
    const expired = await this.prisma.attendance.findMany({
      where: {
        createdAt: { lt: cutoff },
        OR: [
          { checkInPhotoUrl: { not: null } },
          { checkOutPhotoUrl: { not: null } },
          { approvalEvidencePhotoUrls: { isEmpty: false } },
        ],
      },
      select: {
        id: true,
        checkInPhotoUrl: true,
        checkOutPhotoUrl: true,
        approvalEvidencePhotoUrls: true,
      },
      take: 200,
    });
    const expiredSessions = await this.prisma.attendanceSession.findMany({
      where: {
        createdAt: { lt: cutoff },
        OR: [{ checkInPhotoUrl: { not: null } }, { checkOutPhotoUrl: { not: null } }],
      },
      select: { id: true, checkInPhotoUrl: true, checkOutPhotoUrl: true },
      take: 400,
    });
    const expiredCorrectionEvidence = await this.prisma.attendanceCorrectionRequest.findMany({
      where: {
        createdAt: { lt: cutoff },
        OR: [{ evidencePhotoUrl: { not: null } }, { evidencePhotoUrls: { isEmpty: false } }],
      },
      select: { id: true, evidencePhotoUrl: true, evidencePhotoUrls: true },
      take: 200,
    });
    const keys = [
      ...expired.flatMap((record) =>
        [
          record.checkInPhotoUrl,
          record.checkOutPhotoUrl,
          ...record.approvalEvidencePhotoUrls,
        ].filter((key): key is string => Boolean(key)),
      ),
      ...expiredSessions.flatMap((record) =>
        [record.checkInPhotoUrl, record.checkOutPhotoUrl].filter((key): key is string =>
          Boolean(key),
        ),
      ),
      ...expiredCorrectionEvidence.flatMap((record) =>
        [record.evidencePhotoUrl, ...(record.evidencePhotoUrls ?? [])].filter(
          (key): key is string => Boolean(key),
        ),
      ),
    ];
    await Promise.all([...new Set(keys)].map((key) => this.storage.remove(key)));
    if (expired.length) {
      await this.prisma.attendance.updateMany({
        where: { id: { in: expired.map((record) => record.id) } },
        data: {
          checkInPhotoUrl: null,
          checkOutPhotoUrl: null,
          approvalEvidencePhotoUrls: [],
        },
      });
    }
    if (expiredSessions.length)
      await this.prisma.attendanceSession.updateMany({
        where: { id: { in: expiredSessions.map((record) => record.id) } },
        data: { checkInPhotoUrl: null, checkOutPhotoUrl: null },
      });
    if (expiredCorrectionEvidence.length)
      await this.prisma.attendanceCorrectionRequest.updateMany({
        where: {
          id: { in: expiredCorrectionEvidence.map((record) => record.id) },
        },
        data: { evidencePhotoUrl: null, evidencePhotoUrls: [] },
      });
    if (expired.length || expiredSessions.length || expiredCorrectionEvidence.length)
      await this.audit.record({
        action: 'DELETE',
        entity: 'AttendanceAuditPhoto',
        after: {
          count: keys.length,
          attendanceRecords: expired.length,
          sessions: expiredSessions.length,
          correctionEvidence: expiredCorrectionEvidence.length,
          cutoff: cutoff.toISOString(),
        },
      });
  }

  private withoutAuditPhotoKeys<
    T extends {
      checkInPhotoUrl?: string | null;
      checkOutPhotoUrl?: string | null;
    },
  >(record: T) {
    const {
      checkInPhotoUrl: _checkInPhotoUrl,
      checkOutPhotoUrl: _checkOutPhotoUrl,
      ...safe
    } = record;
    return safe;
  }

  private async assertPayslipEditableForDate(
    workDate: Date,
    employeeIds: string[],
    timezone?: string,
  ): Promise<void> {
    if (!this.payslipSync || employeeIds.length === 0) return;
    const resolvedTz = timezone ? resolveSafeTimezone(timezone) : await this.companyTimezone();
    const payrollMonth = isoDateInTimeZone(workDate, resolvedTz).slice(0, 7);
    await this.payslipSync.assertPayrollMonthEditableForEmployees(payrollMonth, employeeIds);
  }

  private async safeEnsurePayslipDraft(
    employeeId: string,
    workDate: Date,
    reason: string,
    timezone?: string,
  ): Promise<void> {
    if (!this.payslipSync) return;
    try {
      const resolvedTz = timezone ? resolveSafeTimezone(timezone) : await this.companyTimezone();
      const payrollMonth = isoDateInTimeZone(workDate, resolvedTz).slice(0, 7);
      await this.payslipSync.ensureDraft(employeeId, payrollMonth, reason);
    } catch (error) {
      this.logger.warn(
        `AttendanceService payslip ensureDraft failed (${reason}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async safeMarkPayslipNeedsRecalc(
    employeeIds: string[],
    workDate: Date,
    reason: string,
    timezone?: string,
  ): Promise<void> {
    if (!this.payslipSync || employeeIds.length === 0) return;
    try {
      const resolvedTz = timezone ? resolveSafeTimezone(timezone) : await this.companyTimezone();
      const payrollMonth = isoDateInTimeZone(workDate, resolvedTz).slice(0, 7);
      await this.payslipSync.markNeedsRecalc(employeeIds, [payrollMonth], reason);
    } catch (error) {
      this.logger.warn(
        `AttendanceService payslip markNeedsRecalc failed (${reason}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
