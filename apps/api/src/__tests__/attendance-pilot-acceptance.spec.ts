import { vi } from 'vitest';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Module,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { APP_GUARD, NestFactory, Reflector } from '@nestjs/core';
import { Prisma } from '@nexus/database';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { RequestUser } from '../common/decorators/current-user.decorator';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { AuditContext, AuditService } from '../core/audit/audit.service';
import { CryptoService } from '../core/crypto/crypto.service';
import { NotificationService } from '../core/notification/notification.service';
import { PrismaService } from '../core/prisma/prisma.service';
import { StorageService } from '../core/storage/storage.service';
import { AttendanceController } from '../modules/attendance/attendance.controller';
import { AttendanceService } from '../modules/attendance/attendance.service';
import { EffectiveAttendanceResolver } from '../modules/attendance/effective-attendance.resolver';
import { FaceController } from '../modules/attendance/face.controller';
import { FaceService } from '../modules/attendance/face.service';
import { ScheduleResolverService } from '../modules/attendance/schedule-resolver.service';
import { SchedulesService } from '../modules/attendance/schedules.service';
import { WorkRosterService } from '../modules/attendance/work-roster.service';
import {
  IntegrationAdminController,
  IntegrationDataController,
} from '../modules/integrations/integrations.controller';
import { IntegrationsService } from '../modules/integrations/integrations.service';
import { TimesheetsController } from '../modules/payroll/timesheets.controller';
import { TimesheetsService } from '../modules/payroll/timesheets.service';

/** Synthetic test-only constants (never use real PII, biometrics, or secrets). */
const SYNTHETIC_TEST_ENCRYPTION_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const SYNTHETIC_LIVENESS_SECRET = 'synthetic-pilot-liveness-signing-secret-do-not-use-in-prod';
const SYNTHETIC_PHOTO_DATA_URL =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

const PILOT_IDS = {
  branchHn: 'branch-pilot-hn',
  branchHcm: 'branch-pilot-hcm',
  locHn: 'loc-pilot-hn',
  locHcm: 'loc-pilot-hcm',
  emp1: 'emp-pilot-01',
  emp2: 'emp-pilot-02',
  userEmp1: 'user-pilot-emp-01',
  userEmp2: 'user-pilot-emp-02',
  userManager: 'user-pilot-manager',
  userAdmin: 'user-pilot-admin',
  schedDay: 'sched-pilot-day',
  schedSplit: 'sched-pilot-split',
  schedAfternoon: 'sched-pilot-afternoon',
} as const;

const PILOT_USERS: Record<string, RequestUser> = {
  employee: {
    id: PILOT_IDS.userEmp1,
    email: 'pilot.emp01@example.test',
    roles: ['employee'],
    permissions: ['attendance:create', 'attendance:read'],
    permissionScopes: {
      'attendance:create': 'ALL',
      'attendance:read': 'SELF',
    },
    employeeId: PILOT_IDS.emp1,
    isSuperAdmin: false,
  },
  'other-employee': {
    id: PILOT_IDS.userEmp2,
    email: 'pilot.emp02@example.test',
    roles: ['employee'],
    permissions: ['attendance:create', 'attendance:read'],
    permissionScopes: {
      'attendance:create': 'ALL',
      'attendance:read': 'SELF',
    },
    employeeId: PILOT_IDS.emp2,
    isSuperAdmin: false,
  },
  manager: {
    id: PILOT_IDS.userManager,
    email: 'pilot.manager@example.test',
    roles: ['manager'],
    permissions: [
      'attendance:create',
      'attendance:read',
      'attendance:update',
      'attendance:review',
      'attendance-policy:read',
      'attendance-policy:update',
      'timesheet:read',
      'timesheet:create',
      'timesheet:update',
      'timesheet:delete',
      'integration:read',
      'integration:create',
      'integration:update',
      'integration:delete',
    ],
    permissionScopes: {
      'attendance:read': 'ALL',
      'attendance:update': 'ALL',
      'attendance:review': 'ALL',
    },
    employeeId: null,
    isSuperAdmin: false,
  },
  admin: {
    id: PILOT_IDS.userAdmin,
    email: 'pilot.admin@example.test',
    roles: ['admin'],
    permissions: [],
    employeeId: null,
    isSuperAdmin: true,
  },
};

/** Generates a deterministic synthetic 128-d unit-like embedding vector. */
function makeSyntheticEmbedding(seed: number): number[] {
  const vec: number[] = [];
  for (let i = 0; i < 128; i++) {
    vec.push(Number((Math.sin(seed * 17 + i * 0.37) * 0.25).toFixed(4)));
  }
  return vec;
}

interface FakeCompanySetting {
  id: string;
  timezone: string;
  requireGps: boolean;
  livenessMode: string;
  faceRecognitionEnabled: boolean;
  faceMatchThreshold: number;
  faceDuplicateThreshold: number;
  attendanceMovementSensitivity: number;
  attendancePhotoEnhancementEnabled: boolean;
  auditRetentionDays: number;
  workUnitMode: 'DAILY' | 'HOURLY';
  latePenaltyPerMinute: Prisma.Decimal;
  missingPunchPenalty: Prisma.Decimal;
  overtimeTriggerMinutes: number;
  overtimeMultiplier: number;
  integrationApiEnabled: boolean;
  integrationAllowedOrigins: string[];
}

interface FakeBranch {
  id: string;
  code: string;
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  isActive: boolean;
  displayOrder: number;
}

interface FakeBranchLocation {
  id: string;
  branchId: string;
  code: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  allowRemote: boolean;
  isActive: boolean;
}

interface FakeEmployee {
  id: string;
  userId: string;
  employeeNo: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  primaryBranchId: string | null;
  workStatus: string;
  deletedAt: Date | null;
  department: { code: string; name: string } | null;
  position: { title: string } | null;
}

interface FakeFaceProfile {
  id: string;
  employeeId: string;
  embedding: Buffer;
  quality: number;
  isPrimary: boolean;
  sampleImageUrl: string | null;
  createdAt: Date;
}

interface FakeWorkSchedule {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  secondStartTime: string | null;
  secondEndTime: string | null;
  displayOrder: number;
}

interface FakeScheduleAssignment {
  id: string;
  employeeId: string;
  workScheduleId: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  weekdays: number[];
  priority: number;
  createdAt: Date;
}

interface FakeDailySchedule {
  id: string;
  rosterMonthId: string;
  employeeId: string;
  workDate: Date;
  workScheduleId: string;
  scheduleName: string;
  source: string;
  note: string | null;
  segments: Array<{
    id: string;
    branchId: string;
    sequence: number;
    startTime: string;
    endTime: string;
  }>;
}

interface FakeAttendance {
  id: string;
  employeeId: string;
  workDate: Date;
  checkInAt: Date | null;
  checkOutAt: Date | null;
  checkInLat: number | null;
  checkInLng: number | null;
  checkOutLat: number | null;
  checkOutLng: number | null;
  checkInPhotoUrl: string | null;
  checkOutPhotoUrl: string | null;
  checkInLocationId: string | null;
  checkOutLocationId: string | null;
  checkInAccuracyMeters: number | null;
  checkOutAccuracyMeters: number | null;
  checkInDistanceMeters: number | null;
  checkOutDistanceMeters: number | null;
  geofenceReason: string | null;
  deviceInfo: Prisma.JsonValue | null;
  matchScore: number | null;
  livenessPassed: boolean;
  livenessChallenge: string | null;
  livenessPolicy: string | null;
  approvalStatus: 'APPROVED' | 'PENDING' | 'REJECTED';
  exceptionType: string | null;
  approvalRequestNote: string | null;
  approvalUpdate: Prisma.JsonValue | null;
  approvalEvidencePhotoUrls: string[];
  manualWorkScheduleId: string | null;
  manualWorkScheduleName: string | null;
  latePenaltyWaived: boolean;
  approvalReviewedAt: Date | null;
  approvalReviewedById: string | null;
  approvalReviewNote: string | null;
  status: string;
  createdAt: Date;
}

interface FakeAttendanceSession {
  id: string;
  attendanceId: string;
  sequence: number;
  checkInAt: Date;
  checkOutAt: Date | null;
  checkInLocationId: string | null;
  checkOutLocationId: string | null;
  checkInPhotoUrl: string | null;
  checkOutPhotoUrl: string | null;
  checkInLat: number | null;
  checkInLng: number | null;
  checkOutLat: number | null;
  checkOutLng: number | null;
  checkInAccuracyMeters: number | null;
  checkOutAccuracyMeters: number | null;
  checkInDistanceMeters: number | null;
  checkOutDistanceMeters: number | null;
  checkOutUpdateCount: number;
  createdAt: Date;
}

interface FakeCorrectionRequest {
  id: string;
  employeeId: string;
  attendanceId: string | null;
  workDate: Date;
  proposedCheckIn: Date | null;
  proposedCheckOut: Date | null;
  reason: string;
  evidencePhotoUrl: string | null;
  evidencePhotoUrls: string[];
  status: 'PENDING' | 'NEEDS_MORE_INFO' | 'APPROVED' | 'REJECTED';
  reviewedById: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface FakeCorrectionHistory {
  id: string;
  requestId: string;
  action: string;
  actorId: string | null;
  note: string | null;
  snapshot: Prisma.JsonValue | null;
  createdAt: Date;
}

interface FakeExceptionRequest {
  id: string;
  employeeId: string;
  attendanceId: string | null;
  workDate: Date;
  exceptionType: string;
  action: string;
  isManualAttendance: boolean;
  status: 'PENDING' | 'NEEDS_MORE_INFO' | 'APPROVED' | 'REJECTED';
  requestNote: string | null;
  photoUrl: string | null;
  evidencePhotoUrls: string[];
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
  reviewedById: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface FakeTimesheetPeriod {
  id: string;
  startDate: Date;
  endDate: Date;
  status: 'DRAFT' | 'REVIEW' | 'LOCKED';
  lockedAt: Date | null;
  lockedById: string | null;
  reopenedAt: Date | null;
  reopenedById: string | null;
  reopenReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface FakeTimesheetEntry {
  id: string;
  periodId: string;
  employeeId: string;
  workDate: Date;
  attendanceId: string | null;
  scheduledMinutes: number;
  workedMinutes: number;
  roundedWorkMinutes: number;
  workUnits: Prisma.Decimal;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  latePenalty: Prisma.Decimal;
  missingPunch: boolean;
  missingPunchPenalty: Prisma.Decimal;
  overtimeMinutes: number;
  overtimeApprovedMinutes: number;
  sourceSnapshot: Prisma.JsonValue | null;
  createdAt: Date;
  updatedAt: Date;
}

interface FakeIntegrationApiKey {
  id: string;
  name: string;
  keyPrefix: string;
  secretHash: string;
  scopes: string[];
  branchIds: string[];
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdById: string | null;
  createdAt: Date;
}

interface FakeIntegrationKpiField {
  id: string;
  key: string;
  label: string;
  fieldType: string;
  required: boolean;
  isActive: boolean;
  sortOrder: number;
}

interface FakeIntegrationKpiEvent {
  id: string;
  apiKeyId: string;
  externalId: string;
  employeeId: string;
  branchId: string;
  occurredAt: Date;
  salesAmount: Prisma.Decimal;
  orderCount: number;
  currency: string;
  payload: Prisma.JsonValue | null;
  createdAt: Date;
}

interface FakeIntegrationIdempotencyRecord {
  id: string;
  apiKeyId: string;
  endpoint: string;
  idempotencyKey: string;
  requestHash: string;
  response: Prisma.JsonValue;
  createdAt: Date;
}

interface FakeWebhookSubscription {
  id: string;
  url: string;
  eventTypes: string[];
  secretCiphertext: Buffer;
  isActive: boolean;
  createdById: string | null;
  createdAt: Date;
}

interface FakeWebhookDelivery {
  id: string;
  subscriptionId: string;
  eventType: string;
  payload: Prisma.JsonValue;
  status: 'PENDING' | 'DELIVERED' | 'DEAD_LETTER';
  attempts: number;
  nextAttemptAt: Date;
  lastStatusCode: number | null;
  lastError: string | null;
  deliveredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface FakeAuditLog {
  id: string;
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  before: Prisma.JsonValue | null;
  after: Prisma.JsonValue | null;
  createdAt: Date;
}

function sameDay(a: Date, b: Date): boolean {
  return a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);
}

function p2002(target: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(`Unique constraint failed on ${target}`, {
    code: 'P2002',
    clientVersion: '5.22.0',
    meta: { target: [target] },
  });
}

interface PilotStore {
  setting: FakeCompanySetting;
  branches: FakeBranch[];
  branchLocations: FakeBranchLocation[];
  employees: FakeEmployee[];
  faceProfiles: FakeFaceProfile[];
  workSchedules: FakeWorkSchedule[];
  scheduleAssignments: FakeScheduleAssignment[];
  dailySchedules: FakeDailySchedule[];
  attendances: FakeAttendance[];
  sessions: FakeAttendanceSession[];
  correctionRequests: FakeCorrectionRequest[];
  correctionHistories: FakeCorrectionHistory[];
  exceptionRequests: FakeExceptionRequest[];
  timesheetPeriods: FakeTimesheetPeriod[];
  timesheetEntries: FakeTimesheetEntry[];
  apiKeys: FakeIntegrationApiKey[];
  kpiFields: FakeIntegrationKpiField[];
  kpiEvents: FakeIntegrationKpiEvent[];
  idempotencyRecords: FakeIntegrationIdempotencyRecord[];
  webhookSubscriptions: FakeWebhookSubscription[];
  webhookDeliveries: FakeWebhookDelivery[];
  auditLogs: FakeAuditLog[];
  storedFiles: Map<string, string>;
  notifications: Array<Record<string, unknown>>;
}

function createSeededPilotStore(): PilotStore {
  return {
    setting: {
      id: 'default',
      timezone: 'Asia/Ho_Chi_Minh',
      requireGps: true,
      livenessMode: 'TURN_HEAD',
      faceRecognitionEnabled: true,
      faceMatchThreshold: 0.55,
      faceDuplicateThreshold: 0.43,
      attendanceMovementSensitivity: 2,
      attendancePhotoEnhancementEnabled: false,
      auditRetentionDays: 90,
      workUnitMode: 'DAILY',
      latePenaltyPerMinute: new Prisma.Decimal(2000),
      missingPunchPenalty: new Prisma.Decimal(50000),
      overtimeTriggerMinutes: 15,
      overtimeMultiplier: 1.5,
      integrationApiEnabled: true,
      integrationAllowedOrigins: [],
    },
    branches: [
      {
        id: PILOT_IDS.branchHn,
        code: 'HN-PILOT',
        name: 'Chi nhánh Pilot Hà Nội',
        address: 'Hà Nội (Synthetic)',
        latitude: 21.0285,
        longitude: 105.8542,
        radiusMeters: 100,
        isActive: true,
        displayOrder: 0,
      },
      {
        id: PILOT_IDS.branchHcm,
        code: 'HCM-PILOT',
        name: 'Chi nhánh Pilot Phụ',
        address: 'Hà Nội 2 (Synthetic)',
        latitude: 21.0287,
        longitude: 105.8542,
        radiusMeters: 150,
        isActive: true,
        displayOrder: 1,
      },
    ],
    branchLocations: [
      {
        id: PILOT_IDS.locHn,
        branchId: PILOT_IDS.branchHn,
        code: 'HN-PILOT-MAIN',
        name: 'Chi nhánh Pilot Hà Nội - Điểm chính',
        latitude: 21.0285,
        longitude: 105.8542,
        radiusMeters: 100,
        allowRemote: false,
        isActive: true,
      },
      {
        id: PILOT_IDS.locHcm,
        branchId: PILOT_IDS.branchHcm,
        code: 'HCM-PILOT-MAIN',
        name: 'Chi nhánh Pilot Phụ - Điểm chính',
        latitude: 21.0287,
        longitude: 105.8542,
        radiusMeters: 150,
        allowRemote: false,
        isActive: true,
      },
    ],
    employees: [
      {
        id: PILOT_IDS.emp1,
        userId: PILOT_IDS.userEmp1,
        employeeNo: 'PILOT-001',
        fullName: 'Nhân viên Pilot 01',
        email: 'pilot.emp01@example.test',
        phone: '0900000001',
        primaryBranchId: PILOT_IDS.branchHn,
        workStatus: 'PERMANENT',
        deletedAt: null,
        department: { code: 'STORE', name: 'Cửa hàng' },
        position: { title: 'Nhân viên bán hàng' },
      },
      {
        id: PILOT_IDS.emp2,
        userId: PILOT_IDS.userEmp2,
        employeeNo: 'PILOT-002',
        fullName: 'Nhân viên Pilot 02',
        email: 'pilot.emp02@example.test',
        phone: '0900000002',
        primaryBranchId: PILOT_IDS.branchHcm,
        workStatus: 'PERMANENT',
        deletedAt: null,
        department: { code: 'STORE', name: 'Cửa hàng' },
        position: { title: 'Nhân viên kho' },
      },
    ],
    faceProfiles: [],
    workSchedules: [
      {
        id: PILOT_IDS.schedDay,
        name: 'Ca hành chính',
        startTime: '08:00',
        endTime: '17:00',
        secondStartTime: null,
        secondEndTime: null,
        displayOrder: 0,
      },
      {
        id: PILOT_IDS.schedSplit,
        name: 'Ca gãy',
        startTime: '08:00',
        endTime: '12:00',
        secondStartTime: '13:30',
        secondEndTime: '17:30',
        displayOrder: 1,
      },
      {
        id: PILOT_IDS.schedAfternoon,
        name: 'Ca chiều',
        startTime: '13:00',
        endTime: '21:00',
        secondStartTime: null,
        secondEndTime: null,
        displayOrder: 2,
      },
    ],
    scheduleAssignments: [
      {
        id: 'assign-pilot-01',
        employeeId: PILOT_IDS.emp1,
        workScheduleId: PILOT_IDS.schedDay,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
        weekdays: [],
        priority: 1,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    ],
    dailySchedules: [],
    attendances: [],
    sessions: [],
    correctionRequests: [],
    correctionHistories: [],
    exceptionRequests: [],
    timesheetPeriods: [],
    timesheetEntries: [],
    apiKeys: [],
    kpiFields: [],
    kpiEvents: [],
    idempotencyRecords: [],
    webhookSubscriptions: [],
    webhookDeliveries: [],
    auditLogs: [],
    storedFiles: new Map(),
    notifications: [],
  };
}

/** Stateful in-memory Prisma double backing real NestJS services/controllers. */
function createFakePrisma(store: PilotStore) {
  const attachAttendanceIncludes = (att: FakeAttendance, include?: Record<string, unknown>) => {
    const out: Record<string, unknown> = { ...att };
    if (include?.sessions) {
      const sessCfg = include.sessions as {
        orderBy?: { sequence?: 'asc' | 'desc' };
        take?: number;
      };
      let list = store.sessions.filter((s) => s.attendanceId === att.id);
      const dir = sessCfg.orderBy?.sequence === 'desc' ? -1 : 1;
      list = [...list].sort((a, b) => (a.sequence - b.sequence) * dir);
      if (sessCfg.take) list = list.slice(0, sessCfg.take);
      out.sessions = list;
    }
    if (include?._count) {
      out._count = {
        sessions: store.sessions.filter((s) => s.attendanceId === att.id).length,
      };
    }
    if (include?.employee) {
      const emp = store.employees.find((e) => e.id === att.employeeId) ?? null;
      out.employee = emp;
    }
    return out;
  };

  const prisma = {
    $transaction: async <T>(
      arg: ((tx: typeof prisma) => Promise<T>) | Promise<unknown>[],
    ): Promise<T> => {
      if (typeof arg === 'function') return arg(prisma);
      return Promise.all(arg) as unknown as T;
    },
    $queryRaw: async () => [
      {
        livenessMode: store.setting.livenessMode,
        faceRecognitionEnabled: store.setting.faceRecognitionEnabled,
        attendanceMovementSensitivity: store.setting.attendanceMovementSensitivity,
        attendancePhotoEnhancementEnabled: store.setting.attendancePhotoEnhancementEnabled,
      },
    ],
    companySetting: {
      findUnique: async () => ({ ...store.setting }),
      findUniqueOrThrow: async () => ({ ...store.setting }),
    },
    branch: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        store.branches.find((b) => {
          if (where.id && b.id !== where.id) return false;
          if (where.isActive !== undefined && b.isActive !== where.isActive) return false;
          return true;
        }) ?? null,
      findMany: async ({ where }: { where?: Record<string, unknown> } = {}) =>
        store.branches.filter((b) => {
          if (where?.isActive !== undefined && b.isActive !== where.isActive) return false;
          const idFilter = where?.id as { in?: string[] } | undefined;
          if (idFilter?.in && !idFilter.in.includes(b.id)) return false;
          return true;
        }),
      count: async ({ where }: { where?: Record<string, unknown> } = {}) =>
        store.branches.filter((b) => {
          if (where?.isActive !== undefined && b.isActive !== where.isActive) return false;
          const idFilter = where?.id as { in?: string[] } | undefined;
          if (idFilter?.in && !idFilter.in.includes(b.id)) return false;
          return true;
        }).length,
    },
    branchLocation: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        store.branchLocations.find((loc) => {
          if (where.id && loc.id !== where.id) return false;
          if (where.isActive !== undefined && loc.isActive !== where.isActive) return false;
          const branchFilter = where.branch as { isActive?: boolean } | undefined;
          if (branchFilter?.isActive !== undefined) {
            const br = store.branches.find((b) => b.id === loc.branchId);
            if (!br || br.isActive !== branchFilter.isActive) return false;
          }
          return true;
        }) ?? null,
      findMany: async ({
        where,
        include,
        select,
      }: {
        where?: Record<string, unknown>;
        include?: Record<string, unknown>;
        select?: Record<string, unknown>;
      } = {}) =>
        store.branchLocations
          .filter((loc) => {
            if (where?.isActive !== undefined && loc.isActive !== where.isActive) return false;
            const idFilter = where?.id as { in?: string[] } | undefined;
            if (idFilter?.in && !idFilter.in.includes(loc.id)) return false;
            if (where?.branchId && loc.branchId !== where.branchId) return false;
            const branchFilter = where?.branch as { isActive?: boolean } | undefined;
            if (branchFilter?.isActive !== undefined) {
              const br = store.branches.find((b) => b.id === loc.branchId);
              if (!br || br.isActive !== branchFilter.isActive) return false;
            }
            return true;
          })
          .map((loc) => ({
            ...loc,
            ...(include?.branch || select?.branch
              ? {
                  branch: store.branches.find((b) => b.id === loc.branchId),
                }
              : {}),
          })),
    },
    employee: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        store.employees.find((e) => {
          if (where.id && e.id !== where.id) return false;
          if (where.deletedAt === null && e.deletedAt !== null) return false;
          return true;
        }) ?? null,
      findUnique: async ({ where }: { where: { id: string } }) =>
        store.employees.find((e) => e.id === where.id) ?? null,
      findMany: async ({ where }: { where?: Record<string, unknown> } = {}) =>
        store.employees.filter((e) => {
          if (where?.deletedAt === null && e.deletedAt !== null) return false;
          const ws = where?.workStatus as { notIn?: string[] } | undefined;
          if (ws?.notIn && ws.notIn.includes(e.workStatus)) return false;
          return true;
        }),
      count: async ({ where }: { where?: Record<string, unknown> } = {}) =>
        store.employees.filter((e) => {
          if (where?.deletedAt === null && e.deletedAt !== null) return false;
          return true;
        }).length,
    },
    faceProfile: {
      findMany: async ({ where }: { where?: Record<string, unknown> } = {}) =>
        store.faceProfiles
          .filter((fp) => {
            if (where?.employeeId) {
              if (typeof where.employeeId === 'string' && fp.employeeId !== where.employeeId)
                return false;
              const notFilter = (where.employeeId as { not?: string }).not;
              if (notFilter && fp.employeeId === notFilter) return false;
            }
            const empWhere = where?.employee as
              | { deletedAt?: null; workStatus?: { notIn?: string[] } }
              | undefined;
            if (empWhere) {
              const emp = store.employees.find((e) => e.id === fp.employeeId);
              if (!emp) return false;
              if (empWhere.deletedAt === null && emp.deletedAt !== null) return false;
              if (empWhere.workStatus?.notIn && empWhere.workStatus.notIn.includes(emp.workStatus))
                return false;
            }
            return true;
          })
          .map((fp) => {
            const emp = store.employees.find((e) => e.id === fp.employeeId);
            return {
              ...fp,
              employee: emp ? { employeeNo: emp.employeeNo, fullName: emp.fullName } : null,
            };
          }),
      count: async ({ where }: { where: { employeeId: string } }) =>
        store.faceProfiles.filter((fp) => fp.employeeId === where.employeeId).length,
      create: async ({ data }: { data: Omit<FakeFaceProfile, 'id' | 'createdAt'> }) => {
        const created: FakeFaceProfile = {
          id: `fp-${randomUUID()}`,
          employeeId: data.employeeId,
          embedding: Buffer.from(data.embedding),
          quality: data.quality ?? 1,
          isPrimary: data.isPrimary ?? false,
          sampleImageUrl: data.sampleImageUrl ?? null,
          createdAt: new Date(),
        };
        store.faceProfiles.push(created);
        return created;
      },
      deleteMany: async ({ where }: { where: { employeeId: string } }) => {
        const before = store.faceProfiles.length;
        store.faceProfiles = store.faceProfiles.filter((fp) => fp.employeeId !== where.employeeId);
        return { count: before - store.faceProfiles.length };
      },
    },
    workSchedule: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        store.workSchedules.find((w) => w.id === where.id) ?? null,
      findMany: async () => [...store.workSchedules],
    },
    employeeDailySchedule: {
      findUnique: async ({
        where,
      }: {
        where: { employeeId_workDate: { employeeId: string; workDate: Date } };
      }) => {
        const found = store.dailySchedules.find(
          (d) =>
            d.employeeId === where.employeeId_workDate.employeeId &&
            sameDay(d.workDate, where.employeeId_workDate.workDate),
        );
        if (!found) return null;
        return {
          ...found,
          workSchedule: store.workSchedules.find((w) => w.id === found.workScheduleId)!,
        };
      },
      findMany: async () =>
        store.dailySchedules.map((d) => ({
          ...d,
          workSchedule: store.workSchedules.find((w) => w.id === d.workScheduleId)!,
        })),
    },
    employeeScheduleOverride: {
      findUnique: async () => null,
      findMany: async () => [],
    },
    employeeWorkScheduleAssignment: {
      findFirst: async ({
        where,
      }: {
        where: { employeeId: string; effectiveFrom?: { lte: Date } };
      }) => {
        const found = store.scheduleAssignments.find(
          (a) =>
            a.employeeId === where.employeeId &&
            (!where.effectiveFrom || a.effectiveFrom <= where.effectiveFrom.lte) &&
            (!a.effectiveTo || !where.effectiveFrom || a.effectiveTo >= where.effectiveFrom.lte),
        );
        if (!found) return null;
        return {
          ...found,
          workSchedule: store.workSchedules.find((w) => w.id === found.workScheduleId)!,
        };
      },
      findMany: async ({ where }: { where?: { employeeId?: { in?: string[] } } } = {}) =>
        store.scheduleAssignments
          .filter((a) => !where?.employeeId?.in || where.employeeId.in.includes(a.employeeId))
          .map((a) => ({
            ...a,
            workSchedule: store.workSchedules.find((w) => w.id === a.workScheduleId)!,
          })),
    },
    attendance: {
      findUnique: async ({
        where,
        include,
      }: {
        where: {
          id?: string;
          employeeId_workDate?: { employeeId: string; workDate: Date };
        };
        include?: Record<string, unknown>;
      }) => {
        const found = store.attendances.find((a) =>
          where.id
            ? a.id === where.id
            : Boolean(
                where.employeeId_workDate &&
                  a.employeeId === where.employeeId_workDate.employeeId &&
                  sameDay(a.workDate, where.employeeId_workDate.workDate),
              ),
        );
        return found ? attachAttendanceIncludes(found, include) : null;
      },
      findUniqueOrThrow: async (args: {
        where: { id: string };
        include?: Record<string, unknown>;
      }) => {
        const found = await prisma.attendance.findUnique(args);
        if (!found) throw new Error(`Attendance ${args.where.id} not found`);
        return found;
      },
      findFirst: async ({
        where,
        include,
      }: {
        where: { id?: string; employeeId?: string };
        include?: Record<string, unknown>;
      }) => {
        const found = store.attendances.find(
          (a) =>
            (!where.id || a.id === where.id) &&
            (!where.employeeId || a.employeeId === where.employeeId),
        );
        return found ? attachAttendanceIncludes(found, include) : null;
      },
      findMany: async ({
        where,
        include,
      }: {
        where?: Record<string, unknown>;
        include?: Record<string, unknown>;
      } = {}) => {
        const list = store.attendances.filter((a) => {
          if (where?.approvalStatus && a.approvalStatus !== where.approvalStatus) return false;
          if (where?.employeeId) {
            if (typeof where.employeeId === 'string' && a.employeeId !== where.employeeId)
              return false;
            const empIn = where.employeeId as { in?: string[] };
            if (empIn?.in && !empIn.in.includes(a.employeeId)) return false;
          }
          const wd = where?.workDate as Date | { gte?: Date; lte?: Date } | undefined;
          if (wd instanceof Date && !sameDay(a.workDate, wd)) return false;
          if (wd && !(wd instanceof Date)) {
            if (wd.gte && a.workDate < wd.gte) return false;
            if (wd.lte && a.workDate > wd.lte) return false;
          }
          const ca = where?.createdAt as { lt?: Date } | undefined;
          if (ca?.lt && !(a.createdAt < ca.lt)) return false;
          return true;
        });
        return list.map((a) => attachAttendanceIncludes(a, include));
      },
      create: async ({
        data,
        include,
      }: {
        data: Partial<FakeAttendance> & { employeeId: string; workDate: Date };
        include?: Record<string, unknown>;
      }) => {
        const created: FakeAttendance = {
          id: `att-${randomUUID()}`,
          employeeId: data.employeeId,
          workDate: data.workDate,
          checkInAt: data.checkInAt ?? null,
          checkOutAt: data.checkOutAt ?? null,
          checkInLat: data.checkInLat ?? null,
          checkInLng: data.checkInLng ?? null,
          checkOutLat: data.checkOutLat ?? null,
          checkOutLng: data.checkOutLng ?? null,
          checkInPhotoUrl: data.checkInPhotoUrl ?? null,
          checkOutPhotoUrl: data.checkOutPhotoUrl ?? null,
          checkInLocationId: data.checkInLocationId ?? null,
          checkOutLocationId: data.checkOutLocationId ?? null,
          checkInAccuracyMeters: data.checkInAccuracyMeters ?? null,
          checkOutAccuracyMeters: data.checkOutAccuracyMeters ?? null,
          checkInDistanceMeters: data.checkInDistanceMeters ?? null,
          checkOutDistanceMeters: data.checkOutDistanceMeters ?? null,
          geofenceReason: data.geofenceReason ?? null,
          deviceInfo: data.deviceInfo ?? null,
          matchScore: data.matchScore ?? null,
          livenessPassed: data.livenessPassed ?? false,
          livenessChallenge: data.livenessChallenge ?? null,
          livenessPolicy: data.livenessPolicy ?? null,
          approvalStatus: data.approvalStatus ?? 'APPROVED',
          exceptionType: data.exceptionType ?? null,
          approvalRequestNote: data.approvalRequestNote ?? null,
          approvalUpdate:
            (data.approvalUpdate as unknown) === Prisma.JsonNull
              ? null
              : (data.approvalUpdate ?? null),
          approvalEvidencePhotoUrls: data.approvalEvidencePhotoUrls ?? [],
          manualWorkScheduleId: data.manualWorkScheduleId ?? null,
          manualWorkScheduleName: data.manualWorkScheduleName ?? null,
          latePenaltyWaived: data.latePenaltyWaived ?? false,
          approvalReviewedAt: data.approvalReviewedAt ?? null,
          approvalReviewedById: data.approvalReviewedById ?? null,
          approvalReviewNote: data.approvalReviewNote ?? null,
          status: data.status ?? 'ABSENT',
          createdAt: new Date(),
        };
        store.attendances.push(created);
        return attachAttendanceIncludes(created, include);
      },
      update: async ({
        where,
        data,
        include,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
        include?: Record<string, unknown>;
      }) => {
        const idx = store.attendances.findIndex((a) => a.id === where.id);
        if (idx === -1) throw new Error(`Attendance ${where.id} not found`);
        const current = store.attendances[idx];
        const next: Record<string, unknown> = { ...current };
        for (const [k, v] of Object.entries(data)) {
          if (v === undefined) continue;
          next[k] = v === Prisma.JsonNull ? null : v;
        }
        store.attendances[idx] = next as unknown as FakeAttendance;
        return attachAttendanceIncludes(store.attendances[idx], include);
      },
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { employeeId_workDate: { employeeId: string; workDate: Date } };
        create: Partial<FakeAttendance> & { employeeId: string; workDate: Date };
        update: Record<string, unknown>;
      }) => {
        const existing = store.attendances.find(
          (a) =>
            a.employeeId === where.employeeId_workDate.employeeId &&
            sameDay(a.workDate, where.employeeId_workDate.workDate),
        );
        if (existing) {
          return prisma.attendance.update({
            where: { id: existing.id },
            data: update,
          });
        }
        return prisma.attendance.create({ data: create });
      },
      delete: async ({ where }: { where: { id: string } }) => {
        store.attendances = store.attendances.filter((a) => a.id !== where.id);
        store.sessions = store.sessions.filter((s) => s.attendanceId !== where.id);
        return { id: where.id };
      },
      updateMany: async () => ({ count: 0 }),
    },
    attendanceSession: {
      findFirst: async ({
        where,
        orderBy,
      }: {
        where: {
          id?: string;
          attendanceId?: string;
          checkOutAt?: null;
        };
        orderBy?: { sequence?: 'asc' | 'desc' };
      }) => {
        let list = store.sessions.filter((s) => {
          if (where.id && s.id !== where.id) return false;
          if (where.attendanceId && s.attendanceId !== where.attendanceId) return false;
          if (where.checkOutAt === null && s.checkOutAt !== null) return false;
          return true;
        });
        const dir = orderBy?.sequence === 'desc' ? -1 : 1;
        list = [...list].sort((a, b) => (a.sequence - b.sequence) * dir);
        return list[0] ?? null;
      },
      findUnique: async ({
        where,
      }: {
        where: { attendanceId_sequence: { attendanceId: string; sequence: number } };
      }) =>
        store.sessions.find(
          (s) =>
            s.attendanceId === where.attendanceId_sequence.attendanceId &&
            s.sequence === where.attendanceId_sequence.sequence,
        ) ?? null,
      findMany: async ({
        where,
        orderBy,
      }: {
        where?: { attendanceId?: string; createdAt?: { lt?: Date } };
        orderBy?: { sequence?: 'asc' | 'desc' };
      } = {}) => {
        const list = store.sessions.filter((s) => {
          if (where?.attendanceId && s.attendanceId !== where.attendanceId) return false;
          if (where?.createdAt?.lt && !(s.createdAt < where.createdAt.lt)) return false;
          return true;
        });
        const dir = orderBy?.sequence === 'desc' ? -1 : 1;
        return [...list].sort((a, b) => (a.sequence - b.sequence) * dir);
      },
      create: async ({
        data,
      }: {
        data: Partial<FakeAttendanceSession> & {
          attendanceId: string;
          sequence: number;
          checkInAt: Date;
        };
      }) => {
        const created: FakeAttendanceSession = {
          id: `sess-${randomUUID()}`,
          attendanceId: data.attendanceId,
          sequence: data.sequence,
          checkInAt: data.checkInAt,
          checkOutAt: data.checkOutAt ?? null,
          checkInLocationId: data.checkInLocationId ?? null,
          checkOutLocationId: data.checkOutLocationId ?? null,
          checkInPhotoUrl: data.checkInPhotoUrl ?? null,
          checkOutPhotoUrl: data.checkOutPhotoUrl ?? null,
          checkInLat: data.checkInLat ?? null,
          checkInLng: data.checkInLng ?? null,
          checkOutLat: data.checkOutLat ?? null,
          checkOutLng: data.checkOutLng ?? null,
          checkInAccuracyMeters: data.checkInAccuracyMeters ?? null,
          checkOutAccuracyMeters: data.checkOutAccuracyMeters ?? null,
          checkInDistanceMeters: data.checkInDistanceMeters ?? null,
          checkOutDistanceMeters: data.checkOutDistanceMeters ?? null,
          checkOutUpdateCount: data.checkOutUpdateCount ?? 0,
          createdAt: new Date(),
        };
        store.sessions.push(created);
        return created;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const idx = store.sessions.findIndex((s) => s.id === where.id);
        if (idx === -1) throw new Error(`Session ${where.id} not found`);
        const current = store.sessions[idx];
        const next: Record<string, unknown> = { ...current };
        for (const [k, v] of Object.entries(data)) {
          if (v === undefined) continue;
          if (
            k === 'checkOutUpdateCount' &&
            typeof v === 'object' &&
            v !== null &&
            'increment' in v
          ) {
            next[k] = current.checkOutUpdateCount + Number((v as { increment: number }).increment);
          } else {
            next[k] = v;
          }
        }
        store.sessions[idx] = next as unknown as FakeAttendanceSession;
        return store.sessions[idx];
      },
      delete: async ({ where }: { where: { id: string } }) => {
        store.sessions = store.sessions.filter((s) => s.id !== where.id);
        return { id: where.id };
      },
      updateMany: async () => ({ count: 0 }),
    },
    attendanceCorrectionRequest: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        store.correctionRequests.find((r) => {
          if (where.id && r.id !== where.id) return false;
          if (where.employeeId && r.employeeId !== where.employeeId) return false;
          if (where.attendanceId && r.attendanceId !== where.attendanceId) return false;
          if (where.workDate instanceof Date && !sameDay(r.workDate, where.workDate)) return false;
          const statusFilter = where.status as string | { in?: string[] } | undefined;
          if (typeof statusFilter === 'string' && r.status !== statusFilter) return false;
          if (
            statusFilter &&
            typeof statusFilter === 'object' &&
            statusFilter.in &&
            !statusFilter.in.includes(r.status)
          )
            return false;
          return true;
        }) ?? null,
      findUnique: async ({ where }: { where: { id: string } }) =>
        store.correctionRequests.find((r) => r.id === where.id) ?? null,
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const found = store.correctionRequests.find((r) => r.id === where.id);
        if (!found) throw new Error(`Correction ${where.id} not found`);
        return found;
      },
      findMany: async ({
        where,
        include,
      }: {
        where?: Record<string, unknown>;
        include?: Record<string, unknown>;
      } = {}) =>
        store.correctionRequests
          .filter((r) => {
            if (where?.status) {
              if (typeof where.status === 'string' && r.status !== where.status) return false;
              const stIn = where.status as { in?: string[] };
              if (stIn?.in && !stIn.in.includes(r.status)) return false;
            }
            if (where?.employeeId) {
              if (typeof where.employeeId === 'string' && r.employeeId !== where.employeeId)
                return false;
              const empIn = where.employeeId as { in?: string[] };
              if (empIn?.in && !empIn.in.includes(r.employeeId)) return false;
            }
            if (where?.attendanceId && typeof where.attendanceId === 'string') {
              if (r.attendanceId !== where.attendanceId) return false;
            }
            const attIn = where?.attendanceId as { in?: string[] } | undefined;
            if (attIn?.in && (!r.attendanceId || !attIn.in.includes(r.attendanceId))) return false;
            const wd = where?.workDate as Date | { gte?: Date; lte?: Date } | undefined;
            if (wd instanceof Date && !sameDay(r.workDate, wd)) return false;
            if (wd && !(wd instanceof Date)) {
              if (wd.gte && r.workDate < wd.gte) return false;
              if (wd.lte && r.workDate > wd.lte) return false;
            }
            const ca = where?.createdAt as { lt?: Date } | undefined;
            if (ca?.lt && !(r.createdAt < ca.lt)) return false;
            return true;
          })
          .map((r) => ({
            ...r,
            ...(include?.history
              ? {
                  history: store.correctionHistories.filter((h) => h.requestId === r.id),
                }
              : {}),
            ...(include?.employee
              ? {
                  employee: store.employees.find((e) => e.id === r.employeeId),
                }
              : {}),
            ...(include?.attendance
              ? {
                  attendance: r.attendanceId
                    ? (store.attendances.find((a) => a.id === r.attendanceId) ?? null)
                    : null,
                }
              : {}),
          })),
      create: async ({
        data,
      }: {
        data: Partial<FakeCorrectionRequest> & {
          employeeId: string;
          workDate: Date;
          reason: string;
        };
      }) => {
        const created: FakeCorrectionRequest = {
          id: `corr-${randomUUID()}`,
          employeeId: data.employeeId,
          attendanceId: data.attendanceId ?? null,
          workDate: data.workDate,
          proposedCheckIn: data.proposedCheckIn ?? null,
          proposedCheckOut: data.proposedCheckOut ?? null,
          reason: data.reason,
          evidencePhotoUrl: data.evidencePhotoUrl ?? null,
          evidencePhotoUrls: data.evidencePhotoUrls ?? [],
          status: data.status ?? 'PENDING',
          reviewedById: data.reviewedById ?? null,
          reviewedAt: data.reviewedAt ?? null,
          reviewNote: data.reviewNote ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        store.correctionRequests.push(created);
        return created;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const idx = store.correctionRequests.findIndex((r) => r.id === where.id);
        if (idx === -1) throw new Error(`Correction ${where.id} not found`);
        const next: Record<string, unknown> = {
          ...store.correctionRequests[idx],
          updatedAt: new Date(),
        };
        for (const [k, v] of Object.entries(data)) {
          if (v !== undefined) next[k] = v;
        }
        store.correctionRequests[idx] = next as unknown as FakeCorrectionRequest;
        return store.correctionRequests[idx];
      },
      updateMany: async () => ({ count: 0 }),
    },
    attendanceCorrectionHistory: {
      create: async ({ data }: { data: Omit<FakeCorrectionHistory, 'id' | 'createdAt'> }) => {
        const created: FakeCorrectionHistory = {
          id: `ch-${randomUUID()}`,
          requestId: data.requestId,
          action: data.action,
          actorId: data.actorId ?? null,
          note: data.note ?? null,
          snapshot: data.snapshot ?? null,
          createdAt: new Date(),
        };
        store.correctionHistories.push(created);
        return created;
      },
    },
    attendanceExceptionRequest: {
      findFirst: async ({
        where,
        include,
      }: {
        where: Record<string, unknown>;
        include?: Record<string, unknown>;
      }) => {
        const found = store.exceptionRequests.find((r) => {
          if (where.id && r.id !== where.id) return false;
          if (where.employeeId && r.employeeId !== where.employeeId) return false;
          if (where.attendanceId && r.attendanceId !== where.attendanceId) return false;
          if (where.exceptionType && r.exceptionType !== where.exceptionType) return false;
          if (where.action && r.action !== where.action) return false;
          if (where.workDate instanceof Date && !sameDay(r.workDate, where.workDate)) return false;
          const st = where.status as string | { in?: string[] } | undefined;
          if (typeof st === 'string' && r.status !== st) return false;
          if (st && typeof st === 'object' && st.in && !st.in.includes(r.status)) return false;
          return true;
        });
        if (!found) return null;
        return {
          ...found,
          ...(include?.employee
            ? { employee: store.employees.find((e) => e.id === found.employeeId) ?? null }
            : {}),
          ...(include?.workSchedule
            ? {
                workSchedule: found.workScheduleId
                  ? (store.workSchedules.find((w) => w.id === found.workScheduleId) ?? null)
                  : null,
              }
            : {}),
          ...(include?.branchLocation
            ? {
                branchLocation: found.branchLocationId
                  ? (store.branchLocations.find((b) => b.id === found.branchLocationId) ?? null)
                  : null,
              }
            : {}),
          ...(include?.attendance
            ? {
                attendance: found.attendanceId
                  ? (store.attendances.find((a) => a.id === found.attendanceId) ?? null)
                  : null,
              }
            : {}),
        };
      },
      findUnique: async ({
        where,
        include,
      }: {
        where: { id: string };
        include?: Record<string, unknown>;
      }) => {
        const found = store.exceptionRequests.find((r) => r.id === where.id);
        if (!found) return null;
        return {
          ...found,
          ...(include?.employee
            ? { employee: store.employees.find((e) => e.id === found.employeeId) ?? null }
            : {}),
          ...(include?.workSchedule
            ? {
                workSchedule: found.workScheduleId
                  ? (store.workSchedules.find((w) => w.id === found.workScheduleId) ?? null)
                  : null,
              }
            : {}),
          ...(include?.branchLocation
            ? {
                branchLocation: found.branchLocationId
                  ? (store.branchLocations.find((b) => b.id === found.branchLocationId) ?? null)
                  : null,
              }
            : {}),
          ...(include?.attendance
            ? {
                attendance: found.attendanceId
                  ? (store.attendances.find((a) => a.id === found.attendanceId) ?? null)
                  : null,
              }
            : {}),
        };
      },
      findMany: async ({
        where,
        include,
      }: {
        where?: Record<string, unknown>;
        include?: Record<string, unknown>;
      } = {}) =>
        store.exceptionRequests
          .filter((r) => {
            if (where?.status) {
              if (typeof where.status === 'string' && r.status !== where.status) return false;
              const stIn = where.status as { in?: string[] };
              if (stIn?.in && !stIn.in.includes(r.status)) return false;
            }
            if (where?.employeeId) {
              if (typeof where.employeeId === 'string' && r.employeeId !== where.employeeId)
                return false;
              const empIn = where.employeeId as { in?: string[] };
              if (empIn?.in && !empIn.in.includes(r.employeeId)) return false;
            }
            const wd = where?.workDate as Date | { gte?: Date; lte?: Date } | undefined;
            if (wd instanceof Date && !sameDay(r.workDate, wd)) return false;
            if (wd && !(wd instanceof Date)) {
              if (wd.gte && r.workDate < wd.gte) return false;
              if (wd.lte && r.workDate > wd.lte) return false;
            }
            return true;
          })
          .map((r) => ({
            ...r,
            ...(include?.employee
              ? { employee: store.employees.find((e) => e.id === r.employeeId) ?? null }
              : {}),
            ...(include?.workSchedule
              ? {
                  workSchedule: r.workScheduleId
                    ? (store.workSchedules.find((w) => w.id === r.workScheduleId) ?? null)
                    : null,
                }
              : {}),
            ...(include?.branchLocation
              ? {
                  branchLocation: r.branchLocationId
                    ? (store.branchLocations.find((b) => b.id === r.branchLocationId) ?? null)
                    : null,
                }
              : {}),
            ...(include?.attendance
              ? {
                  attendance: r.attendanceId
                    ? (store.attendances.find((a) => a.id === r.attendanceId) ?? null)
                    : null,
                }
              : {}),
          })),
      create: async ({
        data,
        include,
      }: {
        data: Partial<FakeExceptionRequest> & {
          employeeId: string;
          workDate: Date;
          exceptionType: string;
        };
        include?: Record<string, unknown>;
      }) => {
        const created: FakeExceptionRequest = {
          id: `exc-${randomUUID()}`,
          employeeId: data.employeeId,
          attendanceId: data.attendanceId ?? null,
          workDate: data.workDate,
          exceptionType: data.exceptionType,
          action: data.action ?? 'REVIEW',
          isManualAttendance: data.isManualAttendance ?? false,
          status: data.status ?? 'PENDING',
          requestNote: data.requestNote ?? null,
          photoUrl: data.photoUrl ?? null,
          evidencePhotoUrls: data.evidencePhotoUrls ?? [],
          proposedCheckIn: data.proposedCheckIn ?? null,
          proposedCheckOut: data.proposedCheckOut ?? null,
          proposedCheckIn2: data.proposedCheckIn2 ?? null,
          proposedCheckOut2: data.proposedCheckOut2 ?? null,
          workScheduleId: data.workScheduleId ?? null,
          workScheduleName: data.workScheduleName ?? null,
          workScheduleBranchIds: data.workScheduleBranchIds ?? [],
          manualScheduleTimes:
            (data.manualScheduleTimes as unknown) === Prisma.JsonNull
              ? null
              : (data.manualScheduleTimes ?? null),
          branchLocationId: data.branchLocationId ?? null,
          targetEmployeeId: data.targetEmployeeId ?? null,
          overtimeMinutes: data.overtimeMinutes ?? null,
          overtimeApprovedMinutes: data.overtimeApprovedMinutes ?? null,
          missingPunchPenalty: data.missingPunchPenalty ?? null,
          payload: (data.payload as unknown) === Prisma.JsonNull ? null : (data.payload ?? null),
          reviewedById: data.reviewedById ?? null,
          reviewedAt: data.reviewedAt ?? null,
          reviewNote: data.reviewNote ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        store.exceptionRequests.push(created);
        return {
          ...created,
          ...(include?.employee
            ? { employee: store.employees.find((e) => e.id === created.employeeId) ?? null }
            : {}),
        };
      },
      update: async ({
        where,
        data,
        include,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
        include?: Record<string, unknown>;
      }) => {
        const idx = store.exceptionRequests.findIndex((r) => r.id === where.id);
        if (idx === -1) throw new Error(`ExceptionRequest ${where.id} not found`);
        const next: Record<string, unknown> = {
          ...store.exceptionRequests[idx],
          updatedAt: new Date(),
        };
        for (const [k, v] of Object.entries(data)) {
          if (v === undefined) continue;
          next[k] = v === Prisma.JsonNull ? null : v;
        }
        store.exceptionRequests[idx] = next as unknown as FakeExceptionRequest;
        const updated = store.exceptionRequests[idx];
        return {
          ...updated,
          ...(include?.employee
            ? { employee: store.employees.find((e) => e.id === updated.employeeId) ?? null }
            : {}),
        };
      },
      delete: async ({ where }: { where: { id: string } }) => {
        store.exceptionRequests = store.exceptionRequests.filter((r) => r.id !== where.id);
        return { id: where.id };
      },
    },
    timesheetPeriod: {
      findMany: async ({
        where,
      }: {
        where?: {
          status?: string;
          startDate?: { lte?: Date };
          endDate?: { gte?: Date };
        };
      } = {}) =>
        store.timesheetPeriods
          .filter((p) => {
            if (where?.status && p.status !== where.status) return false;
            if (where?.startDate?.lte && p.startDate > where.startDate.lte) return false;
            if (where?.endDate?.gte && p.endDate < where.endDate.gte) return false;
            return true;
          })
          .map((p) => ({
            ...p,
            _count: {
              entries: store.timesheetEntries.filter((e) => e.periodId === p.id).length,
            },
          })),
      findFirst: async ({
        where,
      }: {
        where?: {
          status?: string;
          startDate?: { lte?: Date };
          endDate?: { gte?: Date };
        };
      } = {}) =>
        store.timesheetPeriods.find((p) => {
          if (where?.status && p.status !== where.status) return false;
          if (where?.startDate?.lte && p.startDate > where.startDate.lte) return false;
          if (where?.endDate?.gte && p.endDate < where.endDate.gte) return false;
          return true;
        }) ?? null,
      findUnique: async ({ where }: { where: { id: string } }) =>
        store.timesheetPeriods.find((p) => p.id === where.id) ?? null,
      create: async ({ data }: { data: { startDate: Date; endDate: Date } }) => {
        const created: FakeTimesheetPeriod = {
          id: `tsp-${randomUUID()}`,
          startDate: data.startDate,
          endDate: data.endDate,
          status: 'DRAFT',
          lockedAt: null,
          lockedById: null,
          reopenedAt: null,
          reopenedById: null,
          reopenReason: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        store.timesheetPeriods.push(created);
        return created;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const idx = store.timesheetPeriods.findIndex((p) => p.id === where.id);
        if (idx === -1) throw new Error(`TimesheetPeriod ${where.id} not found`);
        const next: Record<string, unknown> = {
          ...store.timesheetPeriods[idx],
          updatedAt: new Date(),
        };
        for (const [k, v] of Object.entries(data)) {
          if (v !== undefined) next[k] = v;
        }
        store.timesheetPeriods[idx] = next as unknown as FakeTimesheetPeriod;
        return store.timesheetPeriods[idx];
      },
      delete: async ({ where }: { where: { id: string } }) => {
        store.timesheetPeriods = store.timesheetPeriods.filter((p) => p.id !== where.id);
        store.timesheetEntries = store.timesheetEntries.filter((e) => e.periodId !== where.id);
        return { id: where.id };
      },
    },
    timesheetEntry: {
      findMany: async ({
        where,
        include,
      }: {
        where?: { periodId?: string; employeeId?: string };
        include?: Record<string, unknown>;
      } = {}) =>
        store.timesheetEntries
          .filter((e) => {
            if (where?.periodId && e.periodId !== where.periodId) return false;
            if (where?.employeeId && e.employeeId !== where.employeeId) return false;
            return true;
          })
          .map((e) => ({
            ...e,
            ...(include?.employee
              ? {
                  employee: store.employees.find((emp) => emp.id === e.employeeId),
                }
              : {}),
          })),
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: {
          periodId_employeeId_workDate: {
            periodId: string;
            employeeId: string;
            workDate: Date;
          };
        };
        create: Partial<FakeTimesheetEntry> & {
          periodId: string;
          employeeId: string;
          workDate: Date;
        };
        update: Partial<FakeTimesheetEntry>;
      }) => {
        const key = where.periodId_employeeId_workDate;
        const idx = store.timesheetEntries.findIndex(
          (e) =>
            e.periodId === key.periodId &&
            e.employeeId === key.employeeId &&
            sameDay(e.workDate, key.workDate),
        );
        if (idx >= 0) {
          store.timesheetEntries[idx] = {
            ...store.timesheetEntries[idx],
            ...update,
            updatedAt: new Date(),
          };
          return store.timesheetEntries[idx];
        }
        const created: FakeTimesheetEntry = {
          id: `tse-${randomUUID()}`,
          periodId: create.periodId,
          employeeId: create.employeeId,
          workDate: create.workDate,
          attendanceId: create.attendanceId ?? null,
          scheduledMinutes: create.scheduledMinutes ?? 0,
          workedMinutes: create.workedMinutes ?? 0,
          roundedWorkMinutes: create.roundedWorkMinutes ?? 0,
          workUnits: create.workUnits ?? new Prisma.Decimal(0),
          lateMinutes: create.lateMinutes ?? 0,
          earlyLeaveMinutes: create.earlyLeaveMinutes ?? 0,
          latePenalty: create.latePenalty ?? new Prisma.Decimal(0),
          missingPunch: create.missingPunch ?? false,
          missingPunchPenalty: create.missingPunchPenalty ?? new Prisma.Decimal(0),
          overtimeMinutes: create.overtimeMinutes ?? 0,
          overtimeApprovedMinutes: create.overtimeApprovedMinutes ?? 0,
          sourceSnapshot: create.sourceSnapshot ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        store.timesheetEntries.push(created);
        return created;
      },
      deleteMany: async ({
        where,
      }: {
        where?: { periodId?: string; id?: { notIn?: string[] } };
      } = {}) => {
        const before = store.timesheetEntries.length;
        store.timesheetEntries = store.timesheetEntries.filter((e) => {
          if (where?.periodId && e.periodId !== where.periodId) return true;
          if (where?.id?.notIn && where.id.notIn.includes(e.id)) return true;
          return false;
        });
        return { count: before - store.timesheetEntries.length };
      },
    },
    integrationApiKey: {
      findMany: async ({ select }: { select?: Record<string, boolean> } = {}) =>
        store.apiKeys.map((k) => {
          if (!select) return { ...k };
          const projected: Record<string, unknown> = {};
          for (const [field, enabled] of Object.entries(select)) {
            if (enabled && field in k) {
              projected[field] = k[field as keyof FakeIntegrationApiKey];
            }
          }
          return projected;
        }),
      findUnique: async ({ where }: { where: { id?: string; keyPrefix?: string } }) =>
        store.apiKeys.find((k) =>
          where.id ? k.id === where.id : k.keyPrefix === where.keyPrefix,
        ) ?? null,
      create: async ({
        data,
      }: {
        data: Omit<FakeIntegrationApiKey, 'id' | 'lastUsedAt' | 'revokedAt' | 'createdAt'>;
      }) => {
        const created: FakeIntegrationApiKey = {
          id: `ikey-${randomUUID()}`,
          name: data.name,
          keyPrefix: data.keyPrefix,
          secretHash: data.secretHash,
          scopes: [...data.scopes],
          branchIds: [...(data.branchIds ?? [])],
          expiresAt: data.expiresAt ?? null,
          lastUsedAt: null,
          revokedAt: null,
          createdById: data.createdById ?? null,
          createdAt: new Date(),
        };
        store.apiKeys.push(created);
        return {
          id: created.id,
          name: created.name,
          keyPrefix: created.keyPrefix,
          scopes: created.scopes,
          branchIds: created.branchIds,
          expiresAt: created.expiresAt,
          createdAt: created.createdAt,
        };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<FakeIntegrationApiKey>;
      }) => {
        const idx = store.apiKeys.findIndex((k) => k.id === where.id);
        if (idx === -1) throw new Error(`ApiKey ${where.id} not found`);
        store.apiKeys[idx] = { ...store.apiKeys[idx], ...data };
        return store.apiKeys[idx];
      },
    },
    integrationKpiField: {
      findMany: async ({ where }: { where?: { isActive?: boolean } } = {}) =>
        store.kpiFields.filter(
          (f) => where?.isActive === undefined || f.isActive === where.isActive,
        ),
      findUnique: async ({ where }: { where: { id: string } }) =>
        store.kpiFields.find((f) => f.id === where.id) ?? null,
      create: async ({ data }: { data: Omit<FakeIntegrationKpiField, 'id' | 'isActive'> }) => {
        const created: FakeIntegrationKpiField = {
          id: `kf-${randomUUID()}`,
          key: data.key,
          label: data.label,
          fieldType: data.fieldType,
          required: data.required ?? false,
          isActive: true,
          sortOrder: data.sortOrder ?? 0,
        };
        store.kpiFields.push(created);
        return created;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        store.kpiFields = store.kpiFields.filter((f) => f.id !== where.id);
        return { id: where.id };
      },
    },
    integrationKpiEvent: {
      findUnique: async ({
        where,
      }: {
        where: { apiKeyId_externalId: { apiKeyId: string; externalId: string } };
      }) =>
        store.kpiEvents.find(
          (e) =>
            e.apiKeyId === where.apiKeyId_externalId.apiKeyId &&
            e.externalId === where.apiKeyId_externalId.externalId,
        ) ?? null,
      create: async ({ data }: { data: Omit<FakeIntegrationKpiEvent, 'id' | 'createdAt'> }) => {
        const dup = store.kpiEvents.find(
          (e) => e.apiKeyId === data.apiKeyId && e.externalId === data.externalId,
        );
        if (dup) throw p2002('apiKeyId_externalId');
        const created: FakeIntegrationKpiEvent = {
          id: `kevt-${randomUUID()}`,
          apiKeyId: data.apiKeyId,
          externalId: data.externalId,
          employeeId: data.employeeId,
          branchId: data.branchId,
          occurredAt: data.occurredAt,
          salesAmount: data.salesAmount,
          orderCount: data.orderCount,
          currency: data.currency,
          payload: data.payload ?? null,
          createdAt: new Date(),
        };
        store.kpiEvents.push(created);
        return created;
      },
    },
    integrationIdempotencyRecord: {
      findUnique: async ({
        where,
      }: {
        where: {
          apiKeyId_endpoint_idempotencyKey: {
            apiKeyId: string;
            endpoint: string;
            idempotencyKey: string;
          };
        };
      }) => {
        const k = where.apiKeyId_endpoint_idempotencyKey;
        return (
          store.idempotencyRecords.find(
            (r) =>
              r.apiKeyId === k.apiKeyId &&
              r.endpoint === k.endpoint &&
              r.idempotencyKey === k.idempotencyKey,
          ) ?? null
        );
      },
      create: async ({
        data,
      }: {
        data: Omit<FakeIntegrationIdempotencyRecord, 'id' | 'createdAt'>;
      }) => {
        const dup = store.idempotencyRecords.find(
          (r) =>
            r.apiKeyId === data.apiKeyId &&
            r.endpoint === data.endpoint &&
            r.idempotencyKey === data.idempotencyKey,
        );
        if (dup) throw p2002('apiKeyId_endpoint_idempotencyKey');
        const created: FakeIntegrationIdempotencyRecord = {
          id: `idem-${randomUUID()}`,
          apiKeyId: data.apiKeyId,
          endpoint: data.endpoint,
          idempotencyKey: data.idempotencyKey,
          requestHash: data.requestHash,
          response: data.response,
          createdAt: new Date(),
        };
        store.idempotencyRecords.push(created);
        return created;
      },
    },
    integrationWebhookSubscription: {
      findMany: async ({
        where,
        select,
      }: {
        where?: {
          isActive?: boolean;
          OR?: Array<{
            eventTypes?: { isEmpty?: boolean; has?: string };
          }>;
        };
        select?: Record<string, unknown>;
      } = {}) =>
        store.webhookSubscriptions
          .filter((s) => {
            if (where?.isActive !== undefined && s.isActive !== where.isActive) return false;
            if (where?.OR) {
              const matchesOr = where.OR.some((clause) => {
                if (clause.eventTypes?.isEmpty) return s.eventTypes.length === 0;
                if (clause.eventTypes?.has) return s.eventTypes.includes(clause.eventTypes.has);
                return false;
              });
              if (!matchesOr) return false;
            }
            return true;
          })
          .map((s) => {
            if (select && !select.secretCiphertext) {
              return {
                id: s.id,
                url: s.url,
                eventTypes: s.eventTypes,
                isActive: s.isActive,
                createdAt: s.createdAt,
                ...(select._count
                  ? {
                      _count: {
                        deliveries: store.webhookDeliveries.filter((d) => d.subscriptionId === s.id)
                          .length,
                      },
                    }
                  : {}),
              };
            }
            return s;
          }),
      findUnique: async ({ where }: { where: { id: string } }) =>
        store.webhookSubscriptions.find((s) => s.id === where.id) ?? null,
      create: async ({
        data,
      }: {
        data: {
          url: string;
          eventTypes: string[];
          secretCiphertext: Buffer;
          createdById?: string;
        };
      }) => {
        const created: FakeWebhookSubscription = {
          id: `wh-${randomUUID()}`,
          url: data.url,
          eventTypes: [...data.eventTypes],
          secretCiphertext: Buffer.from(data.secretCiphertext),
          isActive: true,
          createdById: data.createdById ?? null,
          createdAt: new Date(),
        };
        store.webhookSubscriptions.push(created);
        return {
          id: created.id,
          url: created.url,
          eventTypes: created.eventTypes,
          isActive: created.isActive,
          createdAt: created.createdAt,
        };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<FakeWebhookSubscription>;
      }) => {
        const idx = store.webhookSubscriptions.findIndex((s) => s.id === where.id);
        if (idx === -1) throw new Error(`Webhook ${where.id} not found`);
        store.webhookSubscriptions[idx] = {
          ...store.webhookSubscriptions[idx],
          ...data,
        };
        return store.webhookSubscriptions[idx];
      },
    },
    integrationWebhookDelivery: {
      createMany: async ({
        data,
      }: {
        data: Array<{
          subscriptionId: string;
          eventType: string;
          payload: Prisma.JsonValue;
        }>;
      }) => {
        for (const row of data) {
          store.webhookDeliveries.push({
            id: `whd-${randomUUID()}`,
            subscriptionId: row.subscriptionId,
            eventType: row.eventType,
            payload: row.payload,
            status: 'PENDING',
            attempts: 0,
            nextAttemptAt: new Date(),
            lastStatusCode: null,
            lastError: null,
            deliveredAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }
        return { count: data.length };
      },
      findMany: async ({
        where,
        include,
      }: {
        where?: {
          status?: string;
          nextAttemptAt?: { lte?: Date };
          subscription?: { isActive?: boolean };
        };
        include?: { subscription?: unknown };
      } = {}) =>
        store.webhookDeliveries
          .filter((d) => {
            if (where?.status && d.status !== where.status) return false;
            if (where?.nextAttemptAt?.lte && d.nextAttemptAt > where.nextAttemptAt.lte)
              return false;
            if (where?.subscription?.isActive !== undefined) {
              const sub = store.webhookSubscriptions.find((s) => s.id === d.subscriptionId);
              if (!sub || sub.isActive !== where.subscription.isActive) return false;
            }
            return true;
          })
          .map((d) => ({
            ...d,
            ...(include?.subscription
              ? {
                  subscription: store.webhookSubscriptions.find((s) => s.id === d.subscriptionId)!,
                }
              : {}),
          })),
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const idx = store.webhookDeliveries.findIndex((d) => d.id === where.id);
        if (idx === -1) throw new Error(`Delivery ${where.id} not found`);
        const current = store.webhookDeliveries[idx];
        const next: Record<string, unknown> = {
          ...current,
          updatedAt: new Date(),
        };
        for (const [k, v] of Object.entries(data)) {
          if (v === undefined) continue;
          if (k === 'attempts' && typeof v === 'object' && v !== null && 'increment' in v) {
            next[k] = current.attempts + Number((v as { increment: number }).increment);
          } else {
            next[k] = v;
          }
        }
        store.webhookDeliveries[idx] = next as unknown as FakeWebhookDelivery;
        return store.webhookDeliveries[idx];
      },
    },
    auditLog: {
      create: async ({ data }: { data: Omit<FakeAuditLog, 'id' | 'createdAt'> }) => {
        const created: FakeAuditLog = {
          id: `aud-${randomUUID()}`,
          actorId: data.actorId ?? null,
          action: data.action,
          entity: data.entity,
          entityId: data.entityId ?? null,
          before: data.before ?? null,
          after: data.after ?? null,
          createdAt: new Date(),
        };
        store.auditLogs.push(created);
        return created;
      },
      findMany: async ({ where }: { where?: { entity?: string; entityId?: string } } = {}) =>
        store.auditLogs
          .filter(
            (a) =>
              (!where?.entity || a.entity === where.entity) &&
              (!where?.entityId || a.entityId === where.entityId),
          )
          .map((a) => ({
            ...a,
            actor: a.actorId ? { fullName: a.actorId, email: `${a.actorId}@example.test` } : null,
          })),
      deleteMany: async ({ where }: { where: { entity?: string; entityId?: string } }) => {
        const before = store.auditLogs.length;
        store.auditLogs = store.auditLogs.filter(
          (a) =>
            !(
              (!where.entity || a.entity === where.entity) &&
              (!where.entityId || a.entityId === where.entityId)
            ),
        );
        return { count: before - store.auditLogs.length };
      },
    },
  };

  return prisma;
}

@Injectable()
class SyntheticHeaderAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    const req = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      user?: RequestUser;
    }>();
    const roleKey = req.headers['x-test-user'] ?? 'none';
    const user = PILOT_USERS[roleKey];
    if (!user) throw new UnauthorizedException('Synthetic test auth required');
    req.user = user;
    return true;
  }
}

interface PilotHttpHarness {
  store: PilotStore;
  baseUrl: string;
  integrationsService: IntegrationsService;
  attendanceService: AttendanceService;
  faceService: FaceService;
  timesheetsService: TimesheetsService;
  cryptoService: CryptoService;
  request: <T = unknown>(
    method: string,
    path: string,
    options?: {
      as?: keyof typeof PILOT_USERS | 'none';
      headers?: Record<string, string>;
      body?: unknown;
      rawBody?: string;
    },
  ) => Promise<{ status: number; body: T; text: string }>;
  close: () => Promise<void>;
}

/**
 * Boots a real NestJS HTTP app on 127.0.0.1:0 with global prefix `/api/v1`,
 * real ValidationPipe, real PermissionsGuard, and real controllers/services
 * backed by an in-memory stateful fake Prisma store.
 */
async function createPilotHttpHarness(): Promise<PilotHttpHarness> {
  process.env.FACE_ENCRYPTION_KEY = SYNTHETIC_TEST_ENCRYPTION_KEY;
  process.env.LIVENESS_CHALLENGE_SECRET = SYNTHETIC_LIVENESS_SECRET;

  const store = createSeededPilotStore();
  const fakePrisma = createFakePrisma(store);
  const fakeStorage = {
    putBase64Image: async (prefix: string, dataUrl: string) => {
      const key = `${prefix}/${randomUUID()}.jpg`;
      store.storedFiles.set(key, dataUrl);
      return key;
    },
    presignedDownload: async (key: string) => `signed://${key}`,
    remove: async (key: string) => {
      store.storedFiles.delete(key);
    },
  };
  const fakeAudit = {
    record: async (entry: {
      action: string;
      entity: string;
      entityId?: string;
      before?: unknown;
      after?: unknown;
      ctx?: AuditContext;
    }) => {
      await fakePrisma.auditLog.create({
        data: {
          actorId: entry.ctx?.actorId ?? null,
          action: entry.action,
          entity: entry.entity,
          entityId: entry.entityId ?? null,
          before: (entry.before ?? null) as Prisma.JsonValue | null,
          after: (entry.after ?? null) as Prisma.JsonValue | null,
        },
      });
    },
  };
  const fakeNotifications = {
    notifyPermission: async (
      permission: string,
      payload: Record<string, unknown>,
      excludeActorId?: string,
    ) => {
      store.notifications.push({ permission, payload, excludeActorId });
    },
  };

  @Module({
    controllers: [
      AttendanceController,
      FaceController,
      TimesheetsController,
      IntegrationAdminController,
      IntegrationDataController,
    ],
    providers: [
      { provide: PrismaService, useValue: fakePrisma },
      { provide: StorageService, useValue: fakeStorage },
      { provide: AuditService, useValue: fakeAudit },
      { provide: NotificationService, useValue: fakeNotifications },
      CryptoService,
      ScheduleResolverService,
      SchedulesService,
      WorkRosterService,
      EffectiveAttendanceResolver,
      FaceService,
      AttendanceService,
      TimesheetsService,
      IntegrationsService,
      { provide: APP_GUARD, useClass: SyntheticHeaderAuthGuard },
      { provide: APP_GUARD, useClass: PermissionsGuard },
    ],
  })
  class PilotAcceptanceModule {}

  const app = await NestFactory.create(PilotAcceptanceModule, {
    logger: false,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.setGlobalPrefix('api/v1');
  await app.listen(0, '127.0.0.1');

  const address = app.getHttpServer().address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const request = async <T = unknown>(
    method: string,
    path: string,
    options: {
      as?: keyof typeof PILOT_USERS | 'none';
      headers?: Record<string, string>;
      body?: unknown;
      rawBody?: string;
    } = {},
  ): Promise<{ status: number; body: T; text: string }> => {
    const headers: Record<string, string> = {
      ...(options.as && options.as !== 'none' ? { 'x-test-user': options.as } : {}),
      ...(options.body !== undefined || options.rawBody !== undefined
        ? { 'content-type': 'application/json' }
        : {}),
      ...(options.headers ?? {}),
    };
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body:
        options.rawBody !== undefined
          ? options.rawBody
          : options.body !== undefined
            ? JSON.stringify(options.body)
            : undefined,
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed as T, text };
  };

  return {
    store,
    baseUrl,
    integrationsService: app.get(IntegrationsService),
    attendanceService: app.get(AttendanceService),
    faceService: app.get(FaceService),
    timesheetsService: app.get(TimesheetsService),
    cryptoService: app.get(CryptoService),
    request,
    close: async () => {
      await app.close();
    },
  };
}

describe('Attendance Pilot Acceptance (DEV-NEXT)', () => {
  let harness: PilotHttpHarness;

  const setClock = (isoUtc: string) => {
    vi.useFakeTimers({
      toNotFake: [
        'nextTick',
        'setImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
      ],
    });
    vi.setSystemTime(new Date(isoUtc));
  };

  beforeEach(async () => {
    harness = await createPilotHttpHarness();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await harness.close();
  });

  async function enrollEmp1(embedding = makeSyntheticEmbedding(1)) {
    const res = await harness.request<{ enrolled: number }>(
      'POST',
      '/api/v1/attendance/face/enroll',
      {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embeddings: [embedding],
          sampleImage: SYNTHETIC_PHOTO_DATA_URL,
        },
      },
    );
    expect(res.status).toBe(201);
    return embedding;
  }

  async function issueChallenge(as: 'employee' | 'other-employee' = 'employee') {
    const res = await harness.request<{
      challenge: 'NONE' | 'TURN_LEFT' | 'TURN_RIGHT' | 'SMILE' | 'NOD';
      token: string;
      expiresAt: string;
    }>('POST', '/api/v1/attendance/liveness-challenge', { as });
    expect(res.status).toBe(201);
    return res.body;
  }

  // =========================================================================
  // 1. Check-in / Check-out, Camera & GPS Verification
  // =========================================================================

  describe('1. Check-in / Check-out, Camera & GPS', () => {
    it('TC-CHK-01: GET /api/v1/attendance/check-policy returns GPS and camera/liveness policy', async () => {
      const res = await harness.request<{
        requireGps: boolean;
        livenessMode: string;
        faceRecognitionEnabled: boolean;
      }>('GET', '/api/v1/attendance/check-policy', { as: 'employee' });

      expect(res.status).toBe(200);
      expect(res.body.requireGps).toBe(true);
      expect(res.body.livenessMode).toBe('TURN_HEAD');
      expect(res.body.faceRecognitionEnabled).toBe(true);
    });

    it('TC-CHK-02: check-in enforces self-binding, liveness one-time nonce, and blocks duplicate open session', async () => {
      setClock('2026-12-01T00:55:00.000Z'); // 07:55 Asia/Ho_Chi_Minh (on time for 08:00)
      const embedding = await enrollEmp1();
      const challenge = await issueChallenge('employee');

      // Attempt to spoof emp2 in body; API must bind to authenticated emp1.
      const checkIn = await harness.request<{
        id: string;
        employeeId: string;
        status: string;
        checkInLocationId: string;
      }>('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp2,
          embedding,
          livenessPassed: true,
          livenessChallenge: challenge.challenge,
          livenessToken: challenge.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 15,
          photo: SYNTHETIC_PHOTO_DATA_URL,
        },
      });

      expect(checkIn.status).toBe(201);
      expect(checkIn.body.employeeId).toBe(PILOT_IDS.emp1);
      expect(checkIn.body.status).toBe('PRESENT');
      expect(checkIn.body.checkInLocationId).toBe(PILOT_IDS.locHn);

      // Replaying the same liveness token must be rejected.
      const replay = await harness.request('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: challenge.challenge,
          livenessToken: challenge.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 15,
        },
      });
      expect(replay.status).toBe(400);

      // A second check-in with a fresh token while session 1 is still open must be rejected.
      const challenge2 = await issueChallenge('employee');
      const dupCheckIn = await harness.request('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: challenge2.challenge,
          livenessToken: challenge2.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 15,
        },
      });
      expect(dupCheckIn.status).toBe(400);
    });

    it('TC-CHK-03: check-out completes session, reports OT eligibility in Asia/Ho_Chi_Minh, and allows max 2 sessions/day', async () => {
      const embedding = await enrollEmp1();

      // Session 1 check-in 08:00 ICT -> check-out 12:00 ICT
      setClock('2026-12-01T01:00:00.000Z');
      const c1 = await issueChallenge();
      const in1 = await harness.request('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c1.challenge,
          livenessToken: c1.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });
      expect(in1.status).toBe(201);

      setClock('2026-12-01T05:00:00.000Z'); // 12:00 ICT
      const c2 = await issueChallenge();
      const out1 = await harness.request('POST', '/api/v1/attendance/check-out', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c2.challenge,
          livenessToken: c2.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });
      expect(out1.status).toBe(201);

      // Session 2 check-in 13:00 ICT -> check-out 18:00 ICT (60m OT after 17:00)
      setClock('2026-12-01T06:00:00.000Z');
      const c3 = await issueChallenge();
      const in2 = await harness.request('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c3.challenge,
          livenessToken: c3.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });
      expect(in2.status).toBe(201);

      setClock('2026-12-01T11:00:00.000Z'); // 18:00 ICT
      const c4 = await issueChallenge();
      const out2 = await harness.request<{
        overtime: { canRequest: boolean; eligibleMinutes: number };
      }>('POST', '/api/v1/attendance/check-out', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c4.challenge,
          livenessToken: c4.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });
      expect(out2.status).toBe(201);
      expect(out2.body.overtime.canRequest).toBe(true);
      expect(out2.body.overtime.eligibleMinutes).toBe(60);

      // 3rd check-in on same day must be blocked.
      setClock('2026-12-01T11:30:00.000Z');
      const c5 = await issueChallenge();
      const in3 = await harness.request('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c5.challenge,
          livenessToken: c5.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });
      expect(in3.status).toBe(400);
    });

    it('TC-GPS-01: rejects missing GPS, low accuracy (>200m), and out-of-geofence coordinates', async () => {
      setClock('2026-12-01T01:00:00.000Z');
      const embedding = await enrollEmp1();

      const c1 = await issueChallenge();
      const noGps = await harness.request('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c1.challenge,
          livenessToken: c1.token,
        },
      });
      expect(noGps.status).toBe(400);

      const c2 = await issueChallenge();
      const lowAcc = await harness.request('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c2.challenge,
          livenessToken: c2.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 250,
        },
      });
      expect(lowAcc.status).toBe(400);

      const c3 = await issueChallenge();
      const outside = await harness.request('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c3.challenge,
          livenessToken: c3.token,
          lat: 21.05,
          lng: 105.88,
          accuracyMeters: 15,
        },
      });
      expect(outside.status).toBe(403);
    });

    it('TC-GPS-02: prioritizes primary branch geofence over a closer secondary branch when both match', async () => {
      setClock('2026-12-01T01:00:00.000Z');
      const embedding = await enrollEmp1();
      const c = await issueChallenge();

      // 21.02868 is ~20m from HN (primary, radius 100m) and ~2m from HCM (secondary, radius 150m).
      const res = await harness.request<{ checkInLocationId: string }>(
        'POST',
        '/api/v1/attendance/check-in',
        {
          as: 'employee',
          body: {
            employeeId: PILOT_IDS.emp1,
            embedding,
            livenessPassed: true,
            livenessChallenge: c.challenge,
            livenessToken: c.token,
            lat: 21.02868,
            lng: 105.8542,
            accuracyMeters: 10,
          },
        },
      );
      expect(res.status).toBe(201);
      expect(res.body.checkInLocationId).toBe(PILOT_IDS.locHn);
    });

    it('TC-CAM-01: rejects mismatched face when recognition is enabled and requires audit photo when disabled', async () => {
      setClock('2026-12-01T01:00:00.000Z');
      await enrollEmp1(makeSyntheticEmbedding(1));
      const c = await issueChallenge();

      const wrongFace = await harness.request('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding: makeSyntheticEmbedding(99),
          livenessPassed: true,
          livenessChallenge: c.challenge,
          livenessToken: c.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });
      expect(wrongFace.status).toBe(401);

      // Disable face recognition -> audit photo becomes mandatory.
      harness.store.setting.faceRecognitionEnabled = false;
      const missingPhoto = await harness.request('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });
      expect(missingPhoto.status).toBe(400);

      const withPhoto = await harness.request('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
          photo: SYNTHETIC_PHOTO_DATA_URL,
        },
      });
      expect(withPhoto.status).toBe(201);
    });

    it('TC-CAM-02: manual-requests supports CAMERA_PERMISSION_DENIED and GPS_PERMISSION_DENIED fallback', async () => {
      setClock('2026-12-01T01:00:00.000Z');

      // GPS_PERMISSION_DENIED without branchLocationId must fail validation.
      const missingBranch = await harness.request('POST', '/api/v1/attendance/manual-requests', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          action: 'CHECK_IN',
          workScheduleId: PILOT_IDS.schedDay,
          exceptionType: 'GPS_PERMISSION_DENIED',
          reason: 'Trình duyệt chặn quyền định vị GPS khi mở ca',
          photo: SYNTHETIC_PHOTO_DATA_URL,
        },
      });
      expect(missingBranch.status).toBe(400);

      // CAMERA_PERMISSION_DENIED with photo creates decoupled PENDING AttendanceExceptionRequest (zero write to AttendanceSession).
      const camDenied = await harness.request<{
        id: string;
        approvalStatus: string;
        exceptionType: string;
      }>('POST', '/api/v1/attendance/manual-requests', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          action: 'CHECK_IN',
          workScheduleId: PILOT_IDS.schedDay,
          branchLocationId: PILOT_IDS.locHn,
          exceptionType: 'CAMERA_PERMISSION_DENIED',
          reason: 'Thiết bị Safari iOS chưa cấp quyền camera cho trình duyệt',
          photo: SYNTHETIC_PHOTO_DATA_URL,
        },
      });
      expect(camDenied.status).toBe(201);
      expect(camDenied.body.approvalStatus).toBe('PENDING');
      expect(camDenied.body.exceptionType).toBe('CAMERA_PERMISSION_DENIED');
      expect(harness.store.sessions.length).toBe(0);
      expect(harness.store.exceptionRequests.length).toBe(1);
    });

    it('TC-GPS-05 [RED]: approval-requests CHECK_IN/CHECK_OUT for GPS/Camera permission denial resolve effective session & timesheet without mutating actual AttendanceSession', async () => {
      setClock('2026-12-01T01:00:00.000Z'); // 08:00 ICT
      const reqIn = await harness.request<{ id: string }>(
        'POST',
        '/api/v1/attendance/approval-requests',
        {
          as: 'employee',
          body: {
            employeeId: PILOT_IDS.emp1,
            action: 'CHECK_IN',
            exceptionType: 'GPS_PERMISSION_DENIED',
            branchLocationId: PILOT_IDS.locHn,
            note: 'Không cấp quyền GPS khi chấm vào ca sáng',
            evidencePhotos: [SYNTHETIC_PHOTO_DATA_URL],
          },
        },
      );
      expect(reqIn.status).toBe(201);

      const approveIn = await harness.request('PUT', `/api/v1/attendance/${reqIn.body.id}/review`, {
        as: 'manager',
        body: {
          decision: 'APPROVED',
          branchLocationId: PILOT_IDS.locHn,
          note: 'Đã xác nhận có mặt tại cửa hàng',
        },
      });
      expect(approveIn.status).toBe(200);

      setClock('2026-12-01T10:00:00.000Z'); // 17:00 ICT
      const reqOut = await harness.request<{ id: string }>(
        'POST',
        '/api/v1/attendance/approval-requests',
        {
          as: 'employee',
          body: {
            employeeId: PILOT_IDS.emp1,
            action: 'CHECK_OUT',
            exceptionType: 'GPS_PERMISSION_DENIED',
            branchLocationId: PILOT_IDS.locHn,
            note: 'Không cấp quyền GPS khi chấm ra ca chiều',
            evidencePhotos: [SYNTHETIC_PHOTO_DATA_URL],
          },
        },
      );
      expect(reqOut.status).toBe(201);

      const approveOut = await harness.request(
        'PUT',
        `/api/v1/attendance/${reqOut.body.id}/review`,
        {
          as: 'manager',
          body: {
            decision: 'APPROVED',
            branchLocationId: PILOT_IDS.locHn,
            note: 'Đã xác nhận chấm ra',
          },
        },
      );
      expect(approveOut.status).toBe(200);

      // Hard Invariant 1: actual AttendanceSession stays untouched; timesheet reflects approved effective session.
      expect(harness.store.sessions).toHaveLength(0);
      const period = await harness.request<{ id: string }>('POST', '/api/v1/timesheets', {
        as: 'manager',
        body: { startDate: '2026-12-01', endDate: '2026-12-01' },
      });
      await harness.request('POST', `/api/v1/timesheets/${period.body.id}/recalculate`, {
        as: 'manager',
      });
      const entries = await harness.request<Array<{ workedMinutes: number }>>(
        'GET',
        `/api/v1/timesheets/${period.body.id}/entries?employeeId=${PILOT_IDS.emp1}`,
        { as: 'manager' },
      );
      expect(entries.status).toBe(200);
      expect(entries.body[0].workedMinutes).toBe(540);
    });
  });

  // =========================================================================
  // 2. Approval Workflow
  // =========================================================================

  describe('2. Approval Workflow', () => {
    it('TC-APR-01: supports NEEDS_MORE_INFO -> APPROVED -> cancelApproval -> REJECTED with immutable audit history', async () => {
      setClock('2026-12-01T01:05:00.000Z');
      const created = await harness.request<{ id: string }>(
        'POST',
        '/api/v1/attendance/manual-requests',
        {
          as: 'employee',
          body: {
            employeeId: PILOT_IDS.emp1,
            action: 'CHECK_IN',
            workScheduleId: PILOT_IDS.schedDay,
            branchLocationId: PILOT_IDS.locHn,
            exceptionType: 'FACE_UNRECOGNIZED',
            reason: 'Camera thiếu sáng không nhận diện được khuôn mặt',
            photo: SYNTHETIC_PHOTO_DATA_URL,
          },
        },
      );
      expect(created.status).toBe(201);

      const pending = await harness.request<Array<{ id: string }>>(
        'GET',
        '/api/v1/attendance/pending-approvals',
        { as: 'manager' },
      );
      expect(pending.status).toBe(200);
      expect(pending.body.some((item) => item.id === created.body.id)).toBe(true);

      // Request more info keeps status PENDING
      const needInfo = await harness.request<{ approvalStatus: string }>(
        'PUT',
        `/api/v1/attendance/${created.body.id}/review`,
        {
          as: 'manager',
          body: {
            decision: 'NEEDS_MORE_INFO',
            note: 'Bổ sung ảnh rõ mặt hơn',
          },
        },
      );
      expect(needInfo.status).toBe(200);
      expect(needInfo.body.approvalStatus).toBe('PENDING');

      // Approve -> cancelApproval -> Reject
      const approved = await harness.request<{ approvalStatus: string }>(
        'PUT',
        `/api/v1/attendance/${created.body.id}/review`,
        {
          as: 'manager',
          body: { decision: 'APPROVED', note: 'Đã đối chiếu camera quầy' },
        },
      );
      expect(approved.status).toBe(200);
      expect(approved.body.approvalStatus).toBe('APPROVED');

      const cancelled = await harness.request<{ approvalStatus: string }>(
        'PUT',
        `/api/v1/attendance/${created.body.id}/review`,
        {
          as: 'manager',
          body: { cancelApproval: true, note: 'Mở lại để kiểm tra lại' },
        },
      );
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.approvalStatus).toBe('PENDING');

      const rejected = await harness.request<{ approvalStatus: string }>(
        'PUT',
        `/api/v1/attendance/${created.body.id}/review`,
        {
          as: 'manager',
          body: { decision: 'REJECTED', note: 'Sai ca trực' },
        },
      );
      expect(rejected.status).toBe(200);
      expect(rejected.body.approvalStatus).toBe('REJECTED');

      const history = await harness.request<Array<{ detailAction: string }>>(
        'GET',
        `/api/v1/attendance/${created.body.id}/approval-history`,
        { as: 'manager' },
      );
      expect(history.status).toBe(200);
      expect(history.body.map((h) => h.detailAction)).toEqual([
        'NEEDS_MORE_INFO',
        'APPROVE',
        'CANCEL_APPROVAL',
        'REJECT',
      ]);
    });

    it('TC-APR-02: enforces RBAC — employee cannot submit for another employee or review approvals', async () => {
      setClock('2026-12-01T01:00:00.000Z');

      const crossEmp = await harness.request('POST', '/api/v1/attendance/manual-requests', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp2,
          action: 'CHECK_IN',
          workScheduleId: PILOT_IDS.schedDay,
          branchLocationId: PILOT_IDS.locHn,
          reason: 'Thử gửi hộ nhân viên khác',
          photo: SYNTHETIC_PHOTO_DATA_URL,
        },
      });
      expect(crossEmp.status).toBe(403);

      const selfReview = await harness.request('GET', '/api/v1/attendance/pending-approvals', {
        as: 'employee',
      });
      expect(selfReview.status).toBe(403);
    });

    it('TC-APR-05 [RED]: submitting a second exception (e.g. OVERTIME) on the same day must preserve earlier approved approvalUpdate.items', async () => {
      // Seed an attendance record with an already-approved LATE_ARRIVAL and checkout at 18:00 ICT
      const workDate = new Date('2026-12-02T00:00:00.000Z');
      const att = {
        id: 'att-multi-exc',
        employeeId: PILOT_IDS.emp1,
        workDate,
        checkInAt: new Date('2026-12-02T01:20:00.000Z'), // 08:20 ICT
        checkOutAt: new Date('2026-12-02T11:00:00.000Z'), // 18:00 ICT (60m OT)
        checkInLat: 21.0285,
        checkInLng: 105.8542,
        checkOutLat: 21.0285,
        checkOutLng: 105.8542,
        checkInPhotoUrl: null,
        checkOutPhotoUrl: null,
        checkInLocationId: PILOT_IDS.locHn,
        checkOutLocationId: PILOT_IDS.locHn,
        checkInAccuracyMeters: 10,
        checkOutAccuracyMeters: 10,
        checkInDistanceMeters: 5,
        checkOutDistanceMeters: 5,
        geofenceReason: 'IN_GEOFENCE',
        deviceInfo: null,
        matchScore: 0.98,
        livenessPassed: true,
        livenessChallenge: 'TURN_LEFT',
        livenessPolicy: 'TURN_HEAD',
        approvalStatus: 'APPROVED' as const,
        exceptionType: 'LATE_ARRIVAL',
        approvalRequestNote: 'Kẹt xe có báo trước',
        approvalUpdate: {
          items: [
            {
              type: 'LATE_ARRIVAL',
              decision: 'APPROVED',
              note: 'Đã duyệt miễn phạt đi muộn',
            },
          ],
        } as Prisma.JsonValue,
        approvalEvidencePhotoUrls: [],
        manualWorkScheduleId: null,
        manualWorkScheduleName: null,
        latePenaltyWaived: true,
        approvalReviewedAt: new Date('2026-12-02T02:00:00.000Z'),
        approvalReviewedById: PILOT_IDS.userManager,
        approvalReviewNote: 'Đã duyệt',
        status: 'LATE',
        createdAt: new Date('2026-12-02T01:20:00.000Z'),
      };
      harness.store.attendances.push(att);
      harness.store.sessions.push({
        id: 'sess-multi-exc',
        attendanceId: att.id,
        sequence: 1,
        checkInAt: att.checkInAt,
        checkOutAt: att.checkOutAt,
        checkInLocationId: PILOT_IDS.locHn,
        checkOutLocationId: PILOT_IDS.locHn,
        checkInPhotoUrl: null,
        checkOutPhotoUrl: null,
        checkInLat: 21.0285,
        checkInLng: 105.8542,
        checkOutLat: 21.0285,
        checkOutLng: 105.8542,
        checkInAccuracyMeters: 10,
        checkOutAccuracyMeters: 10,
        checkInDistanceMeters: 5,
        checkOutDistanceMeters: 5,
        checkOutUpdateCount: 0,
        createdAt: att.checkInAt,
      });

      // Employee now submits OVERTIME for the same day -> creates independent AttendanceExceptionRequest without overwriting earlier approved LATE_ARRIVAL on Attendance.
      const otReq = await harness.request<{ id: string; exceptionType: string }>(
        'POST',
        '/api/v1/attendance/approval-requests',
        {
          as: 'employee',
          body: {
            employeeId: PILOT_IDS.emp1,
            attendanceId: att.id,
            action: 'REVIEW',
            exceptionType: 'OVERTIME',
            overtimeMinutes: 60,
            note: 'Ở lại kiểm kê hàng tồn cuối ngày',
            evidencePhotos: [SYNTHETIC_PHOTO_DATA_URL],
          },
        },
      );
      expect(otReq.status).toBe(201);

      const stored = harness.store.attendances.find((a) => a.id === att.id)!;
      const updateObj = stored.approvalUpdate as {
        items?: Array<{ type: string; decision: string }>;
      };
      expect((updateObj.items ?? []).map((item) => item.type)).toContain('LATE_ARRIVAL');
      expect(stored.approvalStatus).toBe('APPROVED');
      expect(
        harness.store.exceptionRequests.some(
          (r) => r.id === otReq.body.id && r.exceptionType === 'OVERTIME' && r.status === 'PENDING',
        ),
      ).toBe(true);
    });
  });

  // =========================================================================
  // 3. Overtime (OT)
  // =========================================================================

  describe('3. Overtime (OT)', () => {
    it('TC-OT-01: validates OT eligibility (must check out, >= trigger minutes, <= actual excess)', async () => {
      const embedding = await enrollEmp1();
      setClock('2026-12-01T01:00:00.000Z'); // 08:00 ICT
      const c1 = await issueChallenge();
      const checkIn = await harness.request<{ id: string }>('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c1.challenge,
          livenessToken: c1.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });
      expect(checkIn.status).toBe(201);

      // Before checkout -> 400
      const beforeOut = await harness.request('POST', '/api/v1/attendance/approval-requests', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          attendanceId: checkIn.body.id,
          action: 'REVIEW',
          exceptionType: 'OVERTIME',
          overtimeMinutes: 30,
          note: 'Xin OT trước khi chấm ra',
        },
      });
      expect(beforeOut.status).toBe(400);

      // Checkout at 17:10 ICT (10m < 15m trigger) -> 400
      setClock('2026-12-01T10:10:00.000Z');
      const c2 = await issueChallenge();
      await harness.request('POST', '/api/v1/attendance/check-out', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c2.challenge,
          livenessToken: c2.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });
      const belowTrigger = await harness.request('POST', '/api/v1/attendance/approval-requests', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          attendanceId: checkIn.body.id,
          action: 'REVIEW',
          exceptionType: 'OVERTIME',
          overtimeMinutes: 10,
          note: 'Xin OT dưới ngưỡng 15 phút',
        },
      });
      expect(belowTrigger.status).toBe(400);

      // Update checkout to 18:00 ICT (60m excess) -> requesting 90m fails, requesting 60m succeeds
      setClock('2026-12-01T11:00:00.000Z');
      const c3 = await issueChallenge();
      await harness.request('POST', '/api/v1/attendance/check-out', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c3.challenge,
          livenessToken: c3.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });

      const overExcess = await harness.request('POST', '/api/v1/attendance/approval-requests', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          attendanceId: checkIn.body.id,
          action: 'REVIEW',
          exceptionType: 'OVERTIME',
          overtimeMinutes: 90,
          note: 'Xin OT vượt quá giờ thực tế',
        },
      });
      expect(overExcess.status).toBe(400);

      const validOt = await harness.request('POST', '/api/v1/attendance/approval-requests', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          attendanceId: checkIn.body.id,
          action: 'REVIEW',
          exceptionType: 'OVERTIME',
          overtimeMinutes: 60,
          note: 'Hoàn thành đơn hàng cuối ngày',
          evidencePhotos: [SYNTHETIC_PHOTO_DATA_URL],
        },
      });
      expect(validOt.status).toBe(201);
    });

    it('TC-OT-02: manager approves partial OT minutes and timesheet recalculation reflects overtimeApprovedMinutes', async () => {
      const embedding = await enrollEmp1();
      setClock('2026-12-01T01:00:00.000Z'); // 08:00 ICT
      const c1 = await issueChallenge();
      const checkIn = await harness.request<{ id: string }>('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c1.challenge,
          livenessToken: c1.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });

      setClock('2026-12-01T11:30:00.000Z'); // 18:30 ICT (90m excess)
      const c2 = await issueChallenge();
      await harness.request('POST', '/api/v1/attendance/check-out', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c2.challenge,
          livenessToken: c2.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });

      const otReq = await harness.request<{ id: string }>(
        'POST',
        '/api/v1/attendance/approval-requests',
        {
          as: 'employee',
          body: {
            employeeId: PILOT_IDS.emp1,
            attendanceId: checkIn.body.id,
            action: 'REVIEW',
            exceptionType: 'OVERTIME',
            overtimeMinutes: 90,
            note: 'Hỗ trợ kiểm kho cuối ngày',
            evidencePhotos: [SYNTHETIC_PHOTO_DATA_URL],
          },
        },
      );
      expect(otReq.status).toBe(201);

      // Missing overtimeApprovedMinutes must be rejected (400)
      const missingMins = await harness.request(
        'PUT',
        `/api/v1/attendance/${otReq.body.id}/review`,
        {
          as: 'manager',
          body: { decision: 'APPROVED', note: 'Thiếu số phút duyệt' },
        },
      );
      expect(missingMins.status).toBe(400);

      // Approve 60 out of 90 requested minutes
      const approved = await harness.request('PUT', `/api/v1/attendance/${otReq.body.id}/review`, {
        as: 'manager',
        body: {
          decision: 'APPROVED',
          overtimeApprovedMinutes: 60,
          note: 'Duyệt 60 phút tăng ca',
        },
      });
      expect(approved.status).toBe(200);

      // Recalculate timesheet -> regular 540 + approved OT 60 = 600 minutes
      const period = await harness.request<{ id: string }>('POST', '/api/v1/timesheets', {
        as: 'manager',
        body: { startDate: '2026-12-01', endDate: '2026-12-01' },
      });
      expect(period.status).toBe(201);

      const recalc = await harness.request(
        'POST',
        `/api/v1/timesheets/${period.body.id}/recalculate`,
        { as: 'manager' },
      );
      expect(recalc.status).toBe(201);

      const entries = await harness.request<
        Array<{
          scheduledMinutes: number;
          workedMinutes: number;
          overtimeMinutes: number;
          overtimeApprovedMinutes: number;
        }>
      >('GET', `/api/v1/timesheets/${period.body.id}/entries?employeeId=${PILOT_IDS.emp1}`, {
        as: 'manager',
      });
      expect(entries.status).toBe(200);
      expect(entries.body).toHaveLength(1);
      expect(entries.body[0].scheduledMinutes).toBe(540);
      expect(entries.body[0].overtimeMinutes).toBe(90);
      expect(entries.body[0].overtimeApprovedMinutes).toBe(60);
      expect(entries.body[0].workedMinutes).toBe(600);
    });

    it('TC-OT-03: keeps workUnits at 1.0x even when overtimeMultiplier=1.5 and only credits APPROVED OT (ignores PENDING/REJECTED)', async () => {
      harness.store.setting.overtimeMultiplier = 1.5;

      const seedOtDay = (
        dateStr: string,
        checkOutIso: string,
        otDecision: 'APPROVED' | 'PENDING' | 'REJECTED',
        requestedMinutes: number,
        approvedMinutes?: number,
      ) => {
        const id = `att-ot-${dateStr}`;
        const workDate = new Date(`${dateStr}T00:00:00.000Z`);
        const checkInAt = new Date(`${dateStr}T01:00:00.000Z`); // 08:00 ICT
        const checkOutAt = new Date(checkOutIso);
        harness.store.attendances.push({
          id,
          employeeId: PILOT_IDS.emp1,
          workDate,
          checkInAt,
          checkOutAt,
          checkInLat: 21.0285,
          checkInLng: 105.8542,
          checkOutLat: 21.0285,
          checkOutLng: 105.8542,
          checkInPhotoUrl: null,
          checkOutPhotoUrl: null,
          checkInLocationId: PILOT_IDS.locHn,
          checkOutLocationId: PILOT_IDS.locHn,
          checkInAccuracyMeters: 10,
          checkOutAccuracyMeters: 10,
          checkInDistanceMeters: 5,
          checkOutDistanceMeters: 5,
          geofenceReason: 'IN_GEOFENCE',
          deviceInfo: null,
          matchScore: 0.98,
          livenessPassed: true,
          livenessChallenge: 'TURN_LEFT',
          livenessPolicy: 'TURN_HEAD',
          approvalStatus: 'APPROVED',
          exceptionType: 'OTHER',
          approvalRequestNote: 'Tăng ca cuối ngày',
          approvalUpdate: {
            items: [
              {
                type: 'OVERTIME',
                decision: otDecision,
                overtimeMinutes: requestedMinutes,
                ...(approvedMinutes !== undefined
                  ? { overtimeApprovedMinutes: approvedMinutes }
                  : {}),
              },
            ],
          } as Prisma.JsonValue,
          approvalEvidencePhotoUrls: [],
          manualWorkScheduleId: null,
          manualWorkScheduleName: null,
          latePenaltyWaived: false,
          approvalReviewedAt: null,
          approvalReviewedById: null,
          approvalReviewNote: null,
          status: 'PRESENT',
          createdAt: checkInAt,
        });
        harness.store.sessions.push({
          id: `sess-ot-${dateStr}`,
          attendanceId: id,
          sequence: 1,
          checkInAt,
          checkOutAt,
          checkInLocationId: PILOT_IDS.locHn,
          checkOutLocationId: PILOT_IDS.locHn,
          checkInPhotoUrl: null,
          checkOutPhotoUrl: null,
          checkInLat: 21.0285,
          checkInLng: 105.8542,
          checkOutLat: 21.0285,
          checkOutLng: 105.8542,
          checkInAccuracyMeters: 10,
          checkOutAccuracyMeters: 10,
          checkInDistanceMeters: 5,
          checkOutDistanceMeters: 5,
          checkOutUpdateCount: 0,
          createdAt: checkInAt,
        });
      };

      // Day 1: 90m excess, 60m APPROVED -> 1.0x workUnits = (540 + 60) / 540 = 1.1111 (NOT 1.5x = 1.1667)
      seedOtDay('2026-12-21', '2026-12-21T11:30:00.000Z', 'APPROVED', 90, 60);
      // Day 2: 60m excess, PENDING -> overtimeApprovedMinutes = 0, workUnits = 1.0
      seedOtDay('2026-12-22', '2026-12-22T11:00:00.000Z', 'PENDING', 60);
      // Day 3: 60m excess, REJECTED -> overtimeApprovedMinutes = 0, workUnits = 1.0
      seedOtDay('2026-12-23', '2026-12-23T11:00:00.000Z', 'REJECTED', 60, 0);

      const period = await harness.request<{ id: string }>('POST', '/api/v1/timesheets', {
        as: 'manager',
        body: { startDate: '2026-12-21', endDate: '2026-12-23' },
      });
      expect(period.status).toBe(201);

      // DAILY mode: workUnits keeps 1.0x
      harness.store.setting.workUnitMode = 'DAILY';
      await harness.request('POST', `/api/v1/timesheets/${period.body.id}/recalculate`, {
        as: 'manager',
      });
      const dailyEntries = await harness.request<
        Array<{
          workDate: string;
          workedMinutes: number;
          workUnits: string;
          overtimeMinutes: number;
          overtimeApprovedMinutes: number;
        }>
      >('GET', `/api/v1/timesheets/${period.body.id}/entries?employeeId=${PILOT_IDS.emp1}`, {
        as: 'manager',
      });
      expect(dailyEntries.status).toBe(200);
      const byDate = new Map(dailyEntries.body.map((e) => [e.workDate.slice(0, 10), e]));

      const d1 = byDate.get('2026-12-21')!;
      expect(d1.overtimeMinutes).toBe(90);
      expect(d1.overtimeApprovedMinutes).toBe(60);
      expect(d1.workedMinutes).toBe(600);
      expect(Number(d1.workUnits)).toBeCloseTo(600 / 540, 4); // 1.0x, NOT 1.5x (630/540)

      const d2 = byDate.get('2026-12-22')!;
      expect(d2.overtimeMinutes).toBe(60);
      expect(d2.overtimeApprovedMinutes).toBe(0);
      expect(d2.workedMinutes).toBe(540);
      expect(Number(d2.workUnits)).toBeCloseTo(1, 4);

      const d3 = byDate.get('2026-12-23')!;
      expect(d3.overtimeMinutes).toBe(60);
      expect(d3.overtimeApprovedMinutes).toBe(0);
      expect(d3.workedMinutes).toBe(540);
      expect(Number(d3.workUnits)).toBeCloseTo(1, 4);

      // HOURLY mode: workUnits also keeps 1.0x (600 / 60 = 10h, NOT 10.5h)
      harness.store.setting.workUnitMode = 'HOURLY';
      await harness.request('POST', `/api/v1/timesheets/${period.body.id}/recalculate`, {
        as: 'manager',
      });
      const hourlyEntries = await harness.request<Array<{ workDate: string; workUnits: string }>>(
        'GET',
        `/api/v1/timesheets/${period.body.id}/entries?employeeId=${PILOT_IDS.emp1}`,
        { as: 'manager' },
      );
      const d1Hourly = hourlyEntries.body.find((e) => e.workDate.slice(0, 10) === '2026-12-21')!;
      expect(Number(d1Hourly.workUnits)).toBeCloseTo(10, 4);
    });
  });

  // =========================================================================
  // 4. Missing-Punch Correction (Bù công)
  // =========================================================================

  describe('4. Missing-Punch Correction (Bù công)', () => {
    it('TC-COR-01: supports correction request lifecycle (create -> duplicate blocked -> NEEDS_MORE_INFO -> update -> approve)', async () => {
      // Seed an existing check-in without check-out on 2026-12-02
      const embedding = await enrollEmp1();
      setClock('2026-12-02T01:00:00.000Z'); // 08:00 ICT
      const c1 = await issueChallenge();
      const checkIn = await harness.request<{ id: string }>('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c1.challenge,
          livenessToken: c1.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });
      expect(checkIn.status).toBe(201);

      // Missing both proposedCheckIn and proposedCheckOut -> 400
      const empty = await harness.request('POST', '/api/v1/attendance/correction-requests', {
        as: 'employee',
        body: {
          workDate: '2026-12-02',
          reason: 'Quên chấm công nhưng không nhập giờ',
        },
      });
      expect(empty.status).toBe(400);

      // Submit missing check-out correction
      const created = await harness.request<{ id: string; status: string }>(
        'POST',
        '/api/v1/attendance/correction-requests',
        {
          as: 'employee',
          body: {
            workDate: '2026-12-02',
            proposedCheckOut: '2026-12-02T10:00:00.000Z', // 17:00 ICT
            reason: 'Quên chấm ra khi đóng ca cửa hàng',
            evidencePhoto: SYNTHETIC_PHOTO_DATA_URL,
          },
        },
      );
      expect(created.status).toBe(201);
      expect(created.body.status).toBe('PENDING');

      // Duplicate active request on same day -> 400
      const dup = await harness.request('POST', '/api/v1/attendance/correction-requests', {
        as: 'employee',
        body: {
          workDate: '2026-12-02',
          proposedCheckOut: '2026-12-02T10:00:00.000Z',
          reason: 'Gửi trùng yêu cầu bù công',
        },
      });
      expect(dup.status).toBe(400);

      // Manager requests more info -> employee amends -> manager approves
      const moreInfo = await harness.request(
        'PUT',
        `/api/v1/attendance/correction-requests/${created.body.id}/review`,
        {
          as: 'manager',
          body: {
            decision: 'NEEDS_MORE_INFO',
            note: 'Ghi rõ giờ bàn giao ca',
          },
        },
      );
      expect(moreInfo.status).toBe(200);

      const updated = await harness.request<{ status: string }>(
        'PUT',
        `/api/v1/attendance/correction-requests/${created.body.id}`,
        {
          as: 'employee',
          body: {
            proposedCheckOut: '2026-12-02T10:00:00.000Z',
            reason: 'Đã bàn giao chìa khóa lúc 17:00 với quản lý ca',
          },
        },
      );
      expect(updated.status).toBe(200);
      expect(updated.body.status).toBe('PENDING');

      const approved = await harness.request<{ status: string }>(
        'PUT',
        `/api/v1/attendance/correction-requests/${created.body.id}/review`,
        {
          as: 'manager',
          body: { decision: 'APPROVED', note: 'Xác nhận khớp camera' },
        },
      );
      expect(approved.status).toBe(200);
      expect(approved.body.status).toBe('APPROVED');

      // Hard Invariant 1: actual session checkOutAt stays null; effective overlay applies proposedCheckOut.
      const sess = harness.store.sessions.find((s) => s.attendanceId === checkIn.body.id);
      expect(sess?.checkOutAt).toBeNull();
      const detail = await harness.request<{
        effective?: { sessions?: Array<{ checkOutAt: string | null }> };
      }>('GET', `/api/v1/attendance/${checkIn.body.id}`, { as: 'employee' });
      expect(detail.status).toBe(200);
      expect(detail.body.effective?.sessions?.[0]?.checkOutAt).toBe('2026-12-02T10:00:00.000Z');
      const history = await harness.request<Array<{ history: Array<{ action: string }> }>>(
        'GET',
        `/api/v1/attendance/${checkIn.body.id}/correction-requests`,
        {
          as: 'employee',
        },
      );
      expect(history.status).toBe(200);
      expect(history.body[0].history.map((h) => h.action)).toEqual([
        'CREATED',
        'REQUESTED_MORE_INFO',
        'UPDATED',
        'APPROVED',
      ]);
    });

    it('TC-COR-02: MISSED_PUNCH via approval-requests creates/updates session and applies missingPunchPenalty on timesheet', async () => {
      const req = await harness.request<{ id: string }>(
        'POST',
        '/api/v1/attendance/approval-requests',
        {
          as: 'employee',
          body: {
            employeeId: PILOT_IDS.emp1,
            workDate: '2026-12-03',
            action: 'REVIEW',
            exceptionType: 'MISSED_PUNCH',
            proposedCheckIn: '2026-12-03T01:00:00.000Z', // 08:00 ICT
            proposedCheckOut: '2026-12-03T10:00:00.000Z', // 17:00 ICT
            note: 'Quên chấm cả hai lượt do mất kết nối mạng',
            evidencePhotos: [SYNTHETIC_PHOTO_DATA_URL],
          },
        },
      );
      expect(req.status).toBe(201);

      const reviewed = await harness.request('PUT', `/api/v1/attendance/${req.body.id}/review`, {
        as: 'manager',
        body: {
          decision: 'APPROVED',
          missingPunchPenalty: 25000,
          note: 'Duyệt bù công, giảm mức phạt còn 25.000đ',
        },
      });
      expect(reviewed.status).toBe(200);

      const period = await harness.request<{ id: string }>('POST', '/api/v1/timesheets', {
        as: 'manager',
        body: { startDate: '2026-12-03', endDate: '2026-12-03' },
      });
      await harness.request('POST', `/api/v1/timesheets/${period.body.id}/recalculate`, {
        as: 'manager',
      });

      const entries = await harness.request<
        Array<{
          workedMinutes: number;
          missingPunch: boolean;
          missingPunchPenalty: string;
        }>
      >('GET', `/api/v1/timesheets/${period.body.id}/entries?employeeId=${PILOT_IDS.emp1}`, {
        as: 'manager',
      });
      expect(entries.status).toBe(200);
      expect(entries.body[0].workedMinutes).toBe(540);
      expect(entries.body[0].missingPunch).toBe(false);
      expect(Number(entries.body[0].missingPunchPenalty)).toBe(25000);
    });

    it('TC-COR-04 [RED]: correction-requests must reject proposedCheckOut earlier than proposedCheckIn', async () => {
      const res = await harness.request('POST', '/api/v1/attendance/correction-requests', {
        as: 'employee',
        body: {
          workDate: '2026-12-03',
          proposedCheckIn: '2026-12-03T10:00:00.000Z', // 17:00 ICT
          proposedCheckOut: '2026-12-03T01:00:00.000Z', // 08:00 ICT (before check-in!)
          reason: 'Nhập nhầm giờ ra sớm hơn giờ vào',
        },
      });
      expect(res.status).toBe(400);
    });

    it('TC-COR-05 [RED]: approving correction-request for a day without prior Attendance must derive LATE/PRESENT status in company timezone', async () => {
      const created = await harness.request<{ id: string }>(
        'POST',
        '/api/v1/attendance/correction-requests',
        {
          as: 'employee',
          body: {
            workDate: '2026-12-04',
            proposedCheckIn: '2026-12-04T02:30:00.000Z', // 09:30 ICT (90m late for 08:00 shift)
            proposedCheckOut: '2026-12-04T10:00:00.000Z', // 17:00 ICT
            reason: 'Bổ sung công ngày 04/12 đi muộn có báo quản lý',
            evidencePhotos: [SYNTHETIC_PHOTO_DATA_URL],
          },
        },
      );
      expect(created.status).toBe(201);

      const approved = await harness.request(
        'PUT',
        `/api/v1/attendance/correction-requests/${created.body.id}/review`,
        {
          as: 'manager',
          body: { decision: 'APPROVED', note: 'Xác nhận giờ làm' },
        },
      );
      expect(approved.status).toBe(200);

      // Hard Invariant 1: no synthetic Attendance row is created; effective timesheet derives 90m late in company timezone.
      const att = harness.store.attendances.find(
        (a) =>
          a.employeeId === PILOT_IDS.emp1 && a.workDate.toISOString().slice(0, 10) === '2026-12-04',
      );
      expect(att).toBeUndefined();

      const period = await harness.request<{ id: string }>('POST', '/api/v1/timesheets', {
        as: 'manager',
        body: { startDate: '2026-12-04', endDate: '2026-12-04' },
      });
      await harness.request('POST', `/api/v1/timesheets/${period.body.id}/recalculate`, {
        as: 'manager',
      });
      const entries = await harness.request<Array<{ lateMinutes: number; workedMinutes: number }>>(
        'GET',
        `/api/v1/timesheets/${period.body.id}/entries?employeeId=${PILOT_IDS.emp1}`,
        {
          as: 'manager',
        },
      );
      expect(entries.status).toBe(200);
      expect(entries.body[0].lateMinutes).toBe(90);
      expect(entries.body[0].workedMinutes).toBe(450);
    });

    it('TC-COR-06 [RED]: approving correction-request for a day without prior Attendance preserves actual empty layer and exposes effective sessions on detail endpoint', async () => {
      const created = await harness.request<{ id: string }>(
        'POST',
        '/api/v1/attendance/correction-requests',
        {
          as: 'employee',
          body: {
            workDate: '2026-12-04',
            proposedCheckIn: '2026-12-04T01:00:00.000Z', // 08:00 ICT
            proposedCheckOut: '2026-12-04T10:00:00.000Z', // 17:00 ICT
            reason: 'Bổ sung đủ công ngày 04/12 quên chấm cả ngày',
            evidencePhotos: [SYNTHETIC_PHOTO_DATA_URL],
          },
        },
      );
      expect(created.status).toBe(201);

      const approved = await harness.request(
        'PUT',
        `/api/v1/attendance/correction-requests/${created.body.id}/review`,
        {
          as: 'manager',
          body: { decision: 'APPROVED', note: 'Xác nhận đủ công' },
        },
      );
      expect(approved.status).toBe(200);

      const att = harness.store.attendances.find(
        (a) =>
          a.employeeId === PILOT_IDS.emp1 && a.workDate.toISOString().slice(0, 10) === '2026-12-04',
      );
      expect(att).toBeUndefined();

      const detail = await harness.request<{
        id: string;
        effective?: { sessions?: Array<{ checkInAt: string; checkOutAt: string | null }> };
      }>('GET', `/api/v1/attendance/correction-requests/${created.body.id}`, { as: 'manager' });
      expect(detail.status).toBe(200);
      expect(detail.body.id).toBe(created.body.id);
      expect(detail.body.effective?.sessions).toHaveLength(1);
    });
  });

  // =========================================================================
  // 5. Timesheet Recalculation
  // =========================================================================

  describe('5. Timesheet Recalculation', () => {
    it('TC-TS-01: enforces DRAFT -> REVIEW -> LOCKED -> reopen lifecycle and blocks recalculate when LOCKED', async () => {
      const period = await harness.request<{ id: string; status: string }>(
        'POST',
        '/api/v1/timesheets',
        {
          as: 'manager',
          body: { startDate: '2026-12-01', endDate: '2026-12-02' },
        },
      );
      expect(period.status).toBe(201);
      expect(period.body.status).toBe('DRAFT');

      const review = await harness.request<{ status: string }>(
        'PUT',
        `/api/v1/timesheets/${period.body.id}/submit-review`,
        { as: 'manager' },
      );
      expect(review.status).toBe(200);
      expect(review.body.status).toBe('REVIEW');

      const locked = await harness.request<{ status: string }>(
        'PUT',
        `/api/v1/timesheets/${period.body.id}/lock`,
        { as: 'manager' },
      );
      expect(locked.status).toBe(200);
      expect(locked.body.status).toBe('LOCKED');

      const blockedRecalc = await harness.request(
        'POST',
        `/api/v1/timesheets/${period.body.id}/recalculate`,
        { as: 'manager' },
      );
      expect(blockedRecalc.status).toBe(409);

      const reopened = await harness.request<{ status: string }>(
        'PUT',
        `/api/v1/timesheets/${period.body.id}/reopen`,
        {
          as: 'manager',
          body: { reason: 'Mở lại kỳ công để cập nhật đơn bù công đã duyệt' },
        },
      );
      expect(reopened.status).toBe(200);
      expect(reopened.body.status).toBe('DRAFT');

      const allowedRecalc = await harness.request(
        'POST',
        `/api/v1/timesheets/${period.body.id}/recalculate`,
        { as: 'manager' },
      );
      expect(allowedRecalc.status).toBe(201);
    });

    it('TC-TS-02: calculates late minutes, worked minutes, and split-shift segments accurately in Asia/Ho_Chi_Minh timezone', async () => {
      // Assign split shift (08:00-12:00 & 13:30-17:30 = 480m) to emp1 on 2026-12-05
      harness.store.dailySchedules.push({
        id: 'ds-split-05',
        rosterMonthId: 'rm-dec',
        employeeId: PILOT_IDS.emp1,
        workDate: new Date('2026-12-05T00:00:00.000Z'),
        workScheduleId: PILOT_IDS.schedSplit,
        scheduleName: 'Ca gãy',
        source: 'GENERATED',
        note: null,
        segments: [
          {
            id: 'seg-1',
            branchId: PILOT_IDS.branchHn,
            sequence: 1,
            startTime: '08:00',
            endTime: '12:00',
          },
          {
            id: 'seg-2',
            branchId: PILOT_IDS.branchHcm,
            sequence: 2,
            startTime: '13:30',
            endTime: '17:30',
          },
        ],
      });

      const attId = 'att-split-05';
      harness.store.attendances.push({
        id: attId,
        employeeId: PILOT_IDS.emp1,
        workDate: new Date('2026-12-05T00:00:00.000Z'),
        checkInAt: new Date('2026-12-05T01:15:00.000Z'), // 08:15 ICT (15m late)
        checkOutAt: new Date('2026-12-05T10:30:00.000Z'), // 17:30 ICT
        checkInLat: 21.0285,
        checkInLng: 105.8542,
        checkOutLat: 21.0287,
        checkOutLng: 105.8542,
        checkInPhotoUrl: null,
        checkOutPhotoUrl: null,
        checkInLocationId: PILOT_IDS.locHn,
        checkOutLocationId: PILOT_IDS.locHcm,
        checkInAccuracyMeters: 10,
        checkOutAccuracyMeters: 10,
        checkInDistanceMeters: 5,
        checkOutDistanceMeters: 5,
        geofenceReason: 'IN_GEOFENCE',
        deviceInfo: null,
        matchScore: 0.99,
        livenessPassed: true,
        livenessChallenge: 'TURN_LEFT',
        livenessPolicy: 'TURN_HEAD',
        approvalStatus: 'APPROVED',
        exceptionType: null,
        approvalRequestNote: null,
        approvalUpdate: null,
        approvalEvidencePhotoUrls: [],
        manualWorkScheduleId: null,
        manualWorkScheduleName: null,
        latePenaltyWaived: false,
        approvalReviewedAt: null,
        approvalReviewedById: null,
        approvalReviewNote: null,
        status: 'LATE',
        createdAt: new Date('2026-12-05T01:15:00.000Z'),
      });
      harness.store.sessions.push(
        {
          id: 'sess-split-1',
          attendanceId: attId,
          sequence: 1,
          checkInAt: new Date('2026-12-05T01:15:00.000Z'), // 08:15 ICT -> 225m worked, 15m late
          checkOutAt: new Date('2026-12-05T05:00:00.000Z'), // 12:00 ICT
          checkInLocationId: PILOT_IDS.locHn,
          checkOutLocationId: PILOT_IDS.locHn,
          checkInPhotoUrl: null,
          checkOutPhotoUrl: null,
          checkInLat: 21.0285,
          checkInLng: 105.8542,
          checkOutLat: 21.0285,
          checkOutLng: 105.8542,
          checkInAccuracyMeters: 10,
          checkOutAccuracyMeters: 10,
          checkInDistanceMeters: 5,
          checkOutDistanceMeters: 5,
          checkOutUpdateCount: 0,
          createdAt: new Date('2026-12-05T01:15:00.000Z'),
        },
        {
          id: 'sess-split-2',
          attendanceId: attId,
          sequence: 2,
          checkInAt: new Date('2026-12-05T06:30:00.000Z'), // 13:30 ICT -> 240m worked, 0m late
          checkOutAt: new Date('2026-12-05T10:30:00.000Z'), // 17:30 ICT
          checkInLocationId: PILOT_IDS.locHcm,
          checkOutLocationId: PILOT_IDS.locHcm,
          checkInPhotoUrl: null,
          checkOutPhotoUrl: null,
          checkInLat: 21.0287,
          checkInLng: 105.8542,
          checkOutLat: 21.0287,
          checkOutLng: 105.8542,
          checkInAccuracyMeters: 10,
          checkOutAccuracyMeters: 10,
          checkInDistanceMeters: 5,
          checkOutDistanceMeters: 5,
          checkOutUpdateCount: 0,
          createdAt: new Date('2026-12-05T06:30:00.000Z'),
        },
      );

      const period = await harness.request<{ id: string }>('POST', '/api/v1/timesheets', {
        as: 'manager',
        body: { startDate: '2026-12-05', endDate: '2026-12-05' },
      });
      await harness.request('POST', `/api/v1/timesheets/${period.body.id}/recalculate`, {
        as: 'manager',
      });

      const entries = await harness.request<
        Array<{
          scheduledMinutes: number;
          workedMinutes: number;
          lateMinutes: number;
          latePenalty: string;
        }>
      >('GET', `/api/v1/timesheets/${period.body.id}/entries?employeeId=${PILOT_IDS.emp1}`, {
        as: 'manager',
      });
      expect(entries.status).toBe(200);
      expect(entries.body[0].scheduledMinutes).toBe(480);
      expect(entries.body[0].workedMinutes).toBe(465);
      expect(entries.body[0].lateMinutes).toBe(15);
      expect(Number(entries.body[0].latePenalty)).toBe(30000);
    });

    it('TC-TS-04 [RED]: recalculate must NOT credit PENDING or REJECTED manual attendance sessions as worked minutes/work units', async () => {
      // Day 1: Manual attendance REJECTED by manager
      setClock('2026-12-06T01:00:00.000Z'); // 08:00 ICT
      const manualIn = await harness.request<{ id: string }>(
        'POST',
        '/api/v1/attendance/manual-requests',
        {
          as: 'employee',
          body: {
            employeeId: PILOT_IDS.emp1,
            action: 'CHECK_IN',
            workScheduleId: PILOT_IDS.schedDay,
            branchLocationId: PILOT_IDS.locHn,
            exceptionType: 'FACE_UNRECOGNIZED',
            reason: 'Chấm thủ công ngày 06/12 nhưng sau đó bị từ chối',
            photo: SYNTHETIC_PHOTO_DATA_URL,
          },
        },
      );
      expect(manualIn.status).toBe(201);

      // Attach proposedCheckOut on that exception request and reject it
      const exc1 = harness.store.exceptionRequests.find((r) => r.id === manualIn.body.id)!;
      exc1.proposedCheckOut = new Date('2026-12-06T10:00:00.000Z');

      const reject = await harness.request('PUT', `/api/v1/attendance/${manualIn.body.id}/review`, {
        as: 'manager',
        body: { decision: 'REJECTED', note: 'Không có mặt tại cửa hàng' },
      });
      expect(reject.status).toBe(200);

      // Day 2: Manual attendance still PENDING
      setClock('2026-12-07T01:00:00.000Z');
      const manualPending = await harness.request<{ id: string }>(
        'POST',
        '/api/v1/attendance/manual-requests',
        {
          as: 'employee',
          body: {
            employeeId: PILOT_IDS.emp1,
            action: 'CHECK_IN',
            workScheduleId: PILOT_IDS.schedDay,
            branchLocationId: PILOT_IDS.locHn,
            exceptionType: 'FACE_UNRECOGNIZED',
            reason: 'Chấm thủ công ngày 07/12 đang chờ duyệt',
            photo: SYNTHETIC_PHOTO_DATA_URL,
          },
        },
      );
      expect(manualPending.status).toBe(201);
      const exc2 = harness.store.exceptionRequests.find((r) => r.id === manualPending.body.id)!;
      exc2.proposedCheckOut = new Date('2026-12-07T10:00:00.000Z');
      expect(harness.store.sessions).toHaveLength(0);

      const period = await harness.request<{ id: string }>('POST', '/api/v1/timesheets', {
        as: 'manager',
        body: { startDate: '2026-12-06', endDate: '2026-12-07' },
      });
      await harness.request('POST', `/api/v1/timesheets/${period.body.id}/recalculate`, {
        as: 'manager',
      });

      const entries = await harness.request<
        Array<{ workDate: string; workedMinutes: number; workUnits: string }>
      >('GET', `/api/v1/timesheets/${period.body.id}/entries?employeeId=${PILOT_IDS.emp1}`, {
        as: 'manager',
      });
      expect(entries.status).toBe(200);
      expect(entries.body).toHaveLength(2);
      for (const entry of entries.body) {
        expect(entry.workedMinutes).toBe(0);
        expect(Number(entry.workUnits)).toBe(0);
      }
    });

    it('TC-TS-05 [RED]: recalculate must honor approved LATE_ARRIVAL (latePenaltyWaived=true) and waive latePenalty', async () => {
      const embedding = await enrollEmp1();
      setClock('2026-12-08T01:30:00.000Z'); // 08:30 ICT (30m late -> 60,000 VND penalty unless waived)
      const c1 = await issueChallenge();
      const checkIn = await harness.request<{ id: string }>('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c1.challenge,
          livenessToken: c1.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });
      setClock('2026-12-08T10:00:00.000Z'); // 17:00 ICT
      const c2 = await issueChallenge();
      await harness.request('POST', '/api/v1/attendance/check-out', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c2.challenge,
          livenessToken: c2.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });

      // Employee submits LATE_ARRIVAL -> manager approves (waives latePenalty via effective overlay)
      const lateReq = await harness.request<{ id: string }>(
        'POST',
        '/api/v1/attendance/approval-requests',
        {
          as: 'employee',
          body: {
            employeeId: PILOT_IDS.emp1,
            attendanceId: checkIn.body.id,
            action: 'REVIEW',
            exceptionType: 'LATE_ARRIVAL',
            proposedCheckIn: '2026-12-08T01:30:00.000Z',
            note: 'Xin phép đến muộn do đi giao hàng sáng cho chi nhánh',
            evidencePhotos: [SYNTHETIC_PHOTO_DATA_URL],
          },
        },
      );
      expect(lateReq.status).toBe(201);
      const approved = await harness.request<{ latePenaltyWaived: boolean }>(
        'PUT',
        `/api/v1/attendance/${lateReq.body.id}/review`,
        {
          as: 'manager',
          body: { decision: 'APPROVED', note: 'Miễn phạt đi muộn' },
        },
      );
      expect(approved.status).toBe(200);
      expect(approved.body.latePenaltyWaived).toBe(true);

      const period = await harness.request<{ id: string }>('POST', '/api/v1/timesheets', {
        as: 'manager',
        body: { startDate: '2026-12-08', endDate: '2026-12-08' },
      });
      await harness.request('POST', `/api/v1/timesheets/${period.body.id}/recalculate`, {
        as: 'manager',
      });

      const entries = await harness.request<Array<{ latePenalty: string }>>(
        'GET',
        `/api/v1/timesheets/${period.body.id}/entries?employeeId=${PILOT_IDS.emp1}`,
        { as: 'manager' },
      );
      expect(entries.status).toBe(200);
      expect(Number(entries.body[0].latePenalty)).toBe(0);
    });

    it('TC-TS-06 [RED]: recalculate must respect manualWorkScheduleId set via PUT /api/v1/attendance/:id/adjustment', async () => {
      const embedding = await enrollEmp1();
      setClock('2026-12-09T06:00:00.000Z'); // 13:00 ICT (on-time for Ca chiều 13:00-21:00)
      const c1 = await issueChallenge();
      const checkIn = await harness.request<{ id: string }>('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c1.challenge,
          livenessToken: c1.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });
      setClock('2026-12-09T14:00:00.000Z'); // 21:00 ICT
      const c2 = await issueChallenge();
      await harness.request('POST', '/api/v1/attendance/check-out', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c2.challenge,
          livenessToken: c2.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });

      // Manager adjusts this attendance day's schedule to Ca chiều (13:00-21:00)
      const adjusted = await harness.request(
        'PUT',
        `/api/v1/attendance/${checkIn.body.id}/adjustment`,
        {
          as: 'manager',
          body: { workScheduleId: PILOT_IDS.schedAfternoon },
        },
      );
      expect(adjusted.status).toBe(200);

      const period = await harness.request<{ id: string }>('POST', '/api/v1/timesheets', {
        as: 'manager',
        body: { startDate: '2026-12-09', endDate: '2026-12-09' },
      });
      await harness.request('POST', `/api/v1/timesheets/${period.body.id}/recalculate`, {
        as: 'manager',
      });

      const entries = await harness.request<
        Array<{
          scheduledMinutes: number;
          workedMinutes: number;
          lateMinutes: number;
        }>
      >('GET', `/api/v1/timesheets/${period.body.id}/entries?employeeId=${PILOT_IDS.emp1}`, {
        as: 'manager',
      });
      expect(entries.status).toBe(200);
      expect(entries.body[0].scheduledMinutes).toBe(480);
      expect(entries.body[0].workedMinutes).toBe(480);
      expect(entries.body[0].lateMinutes).toBe(0);
    });

    it('TC-TS-07 [RED]: recalculate must prune stale TimesheetEntry rows when an employee no longer has a schedule on that date', async () => {
      const period = await harness.request<{ id: string }>('POST', '/api/v1/timesheets', {
        as: 'manager',
        body: { startDate: '2026-12-10', endDate: '2026-12-10' },
      });
      expect(period.status).toBe(201);

      await harness.request('POST', `/api/v1/timesheets/${period.body.id}/recalculate`, {
        as: 'manager',
      });
      const beforeEntries = await harness.request<Array<{ id: string }>>(
        'GET',
        `/api/v1/timesheets/${period.body.id}/entries?employeeId=${PILOT_IDS.emp1}`,
        { as: 'manager' },
      );
      expect(beforeEntries.body).toHaveLength(1);

      // Remove emp1's schedule assignment and recalculate
      harness.store.scheduleAssignments = [];
      await harness.request('POST', `/api/v1/timesheets/${period.body.id}/recalculate`, {
        as: 'manager',
      });

      const afterEntries = await harness.request<Array<{ id: string }>>(
        'GET',
        `/api/v1/timesheets/${period.body.id}/entries?employeeId=${PILOT_IDS.emp1}`,
        { as: 'manager' },
      );
      expect(afterEntries.status).toBe(200);
      expect(afterEntries.body).toHaveLength(0);
    });

    it('TC-TS-03: LOCKED period guards reject direct DRAFT->LOCKED, DELETE when REVIEW/LOCKED, short reopen reason, and audit valid reopen', async () => {
      const period = await harness.request<{ id: string; status: string }>(
        'POST',
        '/api/v1/timesheets',
        {
          as: 'manager',
          body: { startDate: '2026-12-11', endDate: '2026-12-12' },
        },
      );
      expect(period.status).toBe(201);

      // Cannot lock directly from DRAFT
      const lockDraft = await harness.request('PUT', `/api/v1/timesheets/${period.body.id}/lock`, {
        as: 'manager',
      });
      expect(lockDraft.status).toBe(400);

      // Cannot reopen from DRAFT
      const reopenDraft = await harness.request(
        'PUT',
        `/api/v1/timesheets/${period.body.id}/reopen`,
        { as: 'manager', body: { reason: 'Thử mở lại kỳ còn nháp' } },
      );
      expect(reopenDraft.status).toBe(400);

      // Move DRAFT -> REVIEW -> cannot delete when REVIEW
      await harness.request('PUT', `/api/v1/timesheets/${period.body.id}/submit-review`, {
        as: 'manager',
      });
      const deleteReview = await harness.request('DELETE', `/api/v1/timesheets/${period.body.id}`, {
        as: 'manager',
      });
      expect(deleteReview.status).toBe(400);

      // Move REVIEW -> LOCKED -> blocks recalculate, delete, and short reopen reason
      const locked = await harness.request<{
        status: string;
        lockedAt: string | null;
      }>('PUT', `/api/v1/timesheets/${period.body.id}/lock`, { as: 'manager' });
      expect(locked.status).toBe(200);
      expect(locked.body.status).toBe('LOCKED');
      expect(locked.body.lockedAt).not.toBeNull();

      const recalcLocked = await harness.request(
        'POST',
        `/api/v1/timesheets/${period.body.id}/recalculate`,
        { as: 'manager' },
      );
      expect(recalcLocked.status).toBe(409);

      const deleteLocked = await harness.request('DELETE', `/api/v1/timesheets/${period.body.id}`, {
        as: 'manager',
      });
      expect(deleteLocked.status).toBe(400);

      const shortReason = await harness.request(
        'PUT',
        `/api/v1/timesheets/${period.body.id}/reopen`,
        { as: 'manager', body: { reason: 'abc' } },
      );
      expect(shortReason.status).toBe(400);

      // Valid reopen clears lockedAt, stores reason + actor, writes AuditLog
      const reopened = await harness.request<{
        status: string;
        lockedAt: string | null;
        reopenedAt: string | null;
        reopenReason: string | null;
      }>('PUT', `/api/v1/timesheets/${period.body.id}/reopen`, {
        as: 'manager',
        body: { reason: 'Cần mở lại kỳ đã khóa để xử lý khiếu nại công' },
      });
      expect(reopened.status).toBe(200);
      expect(reopened.body.status).toBe('DRAFT');
      expect(reopened.body.lockedAt).toBeNull();
      expect(reopened.body.reopenedAt).not.toBeNull();
      expect(reopened.body.reopenReason).toBe('Cần mở lại kỳ đã khóa để xử lý khiếu nại công');

      const reopenAudit = harness.store.auditLogs.find(
        (log) =>
          log.entity === 'TimesheetPeriod' &&
          log.entityId === period.body.id &&
          (log.after as Record<string, unknown> | null)?.reason ===
            'Cần mở lại kỳ đã khóa để xử lý khiếu nại công',
      );
      expect(reopenAudit).toBeDefined();
    });

    it('TC-TS-08a [RED]: reviewing a correction-request created while OPEN must return 409 Conflict once its TimesheetPeriod is LOCKED', async () => {
      // Create period (DRAFT/OPEN) and submit correction-request BEFORE locking
      const period = await harness.request<{ id: string }>('POST', '/api/v1/timesheets', {
        as: 'manager',
        body: { startDate: '2026-12-15', endDate: '2026-12-16' },
      });
      expect(period.status).toBe(201);

      const corr = await harness.request<{ id: string }>(
        'POST',
        '/api/v1/attendance/correction-requests',
        {
          as: 'employee',
          body: {
            workDate: '2026-12-15',
            proposedCheckIn: '2026-12-15T01:00:00.000Z',
            proposedCheckOut: '2026-12-15T10:00:00.000Z',
            reason: 'Đơn bù công tạo lúc kỳ công còn mở trước khi khóa',
            evidencePhotos: [SYNTHETIC_PHOTO_DATA_URL],
          },
        },
      );
      expect(corr.status).toBe(201);

      // Lock the period (DRAFT -> REVIEW -> LOCKED)
      await harness.request('PUT', `/api/v1/timesheets/${period.body.id}/submit-review`, {
        as: 'manager',
      });
      const locked = await harness.request<{ status: string }>(
        'PUT',
        `/api/v1/timesheets/${period.body.id}/lock`,
        { as: 'manager' },
      );
      expect(locked.body.status).toBe('LOCKED');

      // Reviewing the pending correction inside the now-LOCKED period must return 409 Conflict
      const reviewLocked = await harness.request(
        'PUT',
        `/api/v1/attendance/correction-requests/${corr.body.id}/review`,
        {
          as: 'manager',
          body: { decision: 'APPROVED', note: 'Thử duyệt sau khi kỳ đã khóa' },
        },
      );
      expect(reviewLocked.status).toBe(409);
    });

    it('TC-TS-08b [RED]: creating (POST) or updating (PUT) a correction-request on a LOCKED workDate must return 409 Conflict', async () => {
      // Create correction on 2026-12-15 while period is OPEN, then LOCK period 2026-12-15..16
      const period = await harness.request<{ id: string }>('POST', '/api/v1/timesheets', {
        as: 'manager',
        body: { startDate: '2026-12-15', endDate: '2026-12-16' },
      });
      const existingCorr = await harness.request<{ id: string }>(
        'POST',
        '/api/v1/attendance/correction-requests',
        {
          as: 'employee',
          body: {
            workDate: '2026-12-15',
            proposedCheckIn: '2026-12-15T01:00:00.000Z',
            proposedCheckOut: '2026-12-15T10:00:00.000Z',
            reason: 'Đơn tạo trước khi khóa để kiểm thử cập nhật sau khi khóa',
            evidencePhotos: [SYNTHETIC_PHOTO_DATA_URL],
          },
        },
      );
      expect(existingCorr.status).toBe(201);

      await harness.request('PUT', `/api/v1/timesheets/${period.body.id}/submit-review`, {
        as: 'manager',
      });
      await harness.request('PUT', `/api/v1/timesheets/${period.body.id}/lock`, { as: 'manager' });

      // Creating a brand-new correction on locked date 2026-12-16 -> 409
      const createOnLocked = await harness.request(
        'POST',
        '/api/v1/attendance/correction-requests',
        {
          as: 'employee',
          body: {
            workDate: '2026-12-16',
            proposedCheckIn: '2026-12-16T01:00:00.000Z',
            proposedCheckOut: '2026-12-16T10:00:00.000Z',
            reason: 'Thử tạo đơn bù công mới trong kỳ đã LOCKED',
          },
        },
      );
      expect(createOnLocked.status).toBe(409);

      // Updating an existing pending correction on locked date 2026-12-15 -> 409
      const updateOnLocked = await harness.request(
        'PUT',
        `/api/v1/attendance/correction-requests/${existingCorr.body.id}`,
        {
          as: 'employee',
          body: {
            proposedCheckIn: '2026-12-15T01:10:00.000Z',
            proposedCheckOut: '2026-12-15T10:00:00.000Z',
            reason: 'Thử sửa đơn bù công sau khi kỳ đã LOCKED',
          },
        },
      );
      expect(updateOnLocked.status).toBe(409);
    });

    it('TC-TS-08c [RED]: approval-requests, manual-requests, and adjustment on a LOCKED workDate must return 409 Conflict', async () => {
      // Seed an existing attendance record on 2026-12-15 before locking
      const attId = 'att-locked-15';
      const workDate = new Date('2026-12-15T00:00:00.000Z');
      harness.store.attendances.push({
        id: attId,
        employeeId: PILOT_IDS.emp1,
        workDate,
        checkInAt: new Date('2026-12-15T01:00:00.000Z'),
        checkOutAt: new Date('2026-12-15T10:00:00.000Z'),
        checkInLat: 21.0285,
        checkInLng: 105.8542,
        checkOutLat: 21.0285,
        checkOutLng: 105.8542,
        checkInPhotoUrl: null,
        checkOutPhotoUrl: null,
        checkInLocationId: PILOT_IDS.locHn,
        checkOutLocationId: PILOT_IDS.locHn,
        checkInAccuracyMeters: 10,
        checkOutAccuracyMeters: 10,
        checkInDistanceMeters: 5,
        checkOutDistanceMeters: 5,
        geofenceReason: 'IN_GEOFENCE',
        deviceInfo: null,
        matchScore: 0.99,
        livenessPassed: true,
        livenessChallenge: 'TURN_LEFT',
        livenessPolicy: 'TURN_HEAD',
        approvalStatus: 'APPROVED',
        exceptionType: null,
        approvalRequestNote: null,
        approvalUpdate: null,
        approvalEvidencePhotoUrls: [],
        manualWorkScheduleId: null,
        manualWorkScheduleName: null,
        latePenaltyWaived: false,
        approvalReviewedAt: null,
        approvalReviewedById: null,
        approvalReviewNote: null,
        status: 'PRESENT',
        createdAt: new Date('2026-12-15T01:00:00.000Z'),
      });

      // Lock period 2026-12-15..2026-12-16
      const period = await harness.request<{ id: string }>('POST', '/api/v1/timesheets', {
        as: 'manager',
        body: { startDate: '2026-12-15', endDate: '2026-12-16' },
      });
      await harness.request('PUT', `/api/v1/timesheets/${period.body.id}/submit-review`, {
        as: 'manager',
      });
      await harness.request('PUT', `/api/v1/timesheets/${period.body.id}/lock`, { as: 'manager' });

      // 1. POST /api/v1/attendance/approval-requests on locked date 2026-12-16 -> 409
      const approvalOnLocked = await harness.request(
        'POST',
        '/api/v1/attendance/approval-requests',
        {
          as: 'employee',
          body: {
            employeeId: PILOT_IDS.emp1,
            workDate: '2026-12-16',
            action: 'REVIEW',
            exceptionType: 'MISSED_PUNCH',
            proposedCheckIn: '2026-12-16T01:00:00.000Z',
            proposedCheckOut: '2026-12-16T10:00:00.000Z',
            note: 'Thử gửi phiếu xin duyệt trong kỳ đã LOCKED',
          },
        },
      );
      expect(approvalOnLocked.status).toBe(409);

      // 2. PUT /api/v1/attendance/:id/adjustment on locked date 2026-12-15 -> 409
      const adjustmentOnLocked = await harness.request(
        'PUT',
        `/api/v1/attendance/${attId}/adjustment`,
        {
          as: 'manager',
          body: { workScheduleId: PILOT_IDS.schedAfternoon },
        },
      );
      expect(adjustmentOnLocked.status).toBe(409);

      // 3. POST /api/v1/attendance/manual-requests while clock falls on locked date 2026-12-16 -> 409
      setClock('2026-12-16T01:00:00.000Z');
      const manualOnLocked = await harness.request('POST', '/api/v1/attendance/manual-requests', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          action: 'CHECK_IN',
          workScheduleId: PILOT_IDS.schedDay,
          branchLocationId: PILOT_IDS.locHn,
          exceptionType: 'FACE_UNRECOGNIZED',
          reason: 'Thử gửi chấm công thủ công trên ngày thuộc kỳ LOCKED',
          photo: SYNTHETIC_PHOTO_DATA_URL,
        },
      });
      expect(manualOnLocked.status).toBe(409);
    });

    it('TC-TS-08d: daily check-in and check-out on today (outside a LOCKED period) still succeed with 201', async () => {
      // Lock an earlier period 2026-12-01..2026-12-10
      const period = await harness.request<{ id: string }>('POST', '/api/v1/timesheets', {
        as: 'manager',
        body: { startDate: '2026-12-01', endDate: '2026-12-10' },
      });
      await harness.request('PUT', `/api/v1/timesheets/${period.body.id}/submit-review`, {
        as: 'manager',
      });
      const locked = await harness.request<{ status: string }>(
        'PUT',
        `/api/v1/timesheets/${period.body.id}/lock`,
        { as: 'manager' },
      );
      expect(locked.body.status).toBe('LOCKED');

      // Daily check-in and check-out on 2026-12-18 (outside the locked period) must still return 201
      const embedding = await enrollEmp1();
      setClock('2026-12-18T01:00:00.000Z'); // 08:00 ICT
      const c1 = await issueChallenge();
      const checkIn = await harness.request('POST', '/api/v1/attendance/check-in', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c1.challenge,
          livenessToken: c1.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });
      expect(checkIn.status).toBe(201);

      setClock('2026-12-18T10:00:00.000Z'); // 17:00 ICT
      const c2 = await issueChallenge();
      const checkOut = await harness.request('POST', '/api/v1/attendance/check-out', {
        as: 'employee',
        body: {
          employeeId: PILOT_IDS.emp1,
          embedding,
          livenessPassed: true,
          livenessChallenge: c2.challenge,
          livenessToken: c2.token,
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
        },
      });
      expect(checkOut.status).toBe(201);
    });
  });
});
