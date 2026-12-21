import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import type { AuditService } from '../../core/audit/audit.service';
import type { NotificationService } from '../../core/notification/notification.service';
import type { PrismaService } from '../../core/prisma/prisma.service';
import type { StorageService } from '../../core/storage/storage.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { LeaveController } from '../leave/leave.controller';
import { LeaveService } from '../leave/leave.service';
import { DailyAttendanceCalculator } from '../payroll/payslips/daily-attendance.calculator';
import { AttendanceCheckoutReminderService } from './attendance-checkout-reminder.service';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import {
  EffectiveAttendanceResolver,
  resolveAttendanceDayFromInputs,
} from './effective-attendance.resolver';
import type { FaceService } from './face.service';
import type { ScheduleResolverService } from './schedule-resolver.service';
import type { SchedulesService } from './schedules.service';
import type { WorkRosterService } from './work-roster.service';

const VALID_PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD=';

function utcDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function vnTime(iso: string, hhmm: string): Date {
  return new Date(`${iso}T${hhmm}:00+07:00`);
}

function createBaseStorageMock(): StorageService {
  return {
    putBase64Image: vi.fn(async (folder: string) => `${folder}/uploaded.jpg`),
    presignedDownload: vi.fn(async (key: string) => `https://cdn.test/${key}`),
    remove: vi.fn(async () => undefined),
  } as unknown as StorageService;
}

function createBaseAuditMock(): AuditService {
  return {
    record: vi.fn(async () => undefined),
  } as unknown as AuditService;
}

function createBaseNotifyMock(): NotificationService {
  return {
    notifyEmployee: vi.fn(async () => undefined),
    notifyPermission: vi.fn(async () => undefined),
  } as unknown as NotificationService;
}

describe('Item 946 Stage 2A — Actual/Effective separation, invariants, evidence & SAPO integration', () => {
  // =========================================================================
  // SCENARIO 1: Hoa Trung Dũng (HTDung) — MISSED_PUNCH APPROVE -> CANCEL_APPROVAL
  // =========================================================================
  it('Scenario 1 (Hoa Trung Dũng): APPROVE MISSED_PUNCH preserves actual missing Out, sets effective Out 22:00, and CANCEL_APPROVAL reverts effective to actual without DB mutation', async () => {
    const workDate = utcDate('2026-12-15');
    const shiftToi = {
      id: 'ws-toi',
      name: 'Ca Tối (17:00-22:00)',
      startTime: '17:00',
      endTime: '22:00',
      secondStartTime: null,
      secondEndTime: null,
    };
    const branchKT = { id: 'br-kt', code: 'KT', name: 'Khâm Thiên' };
    const locKT = { id: 'loc-kt', branchId: 'br-kt', branch: branchKT };

    const attendanceRow = {
      id: 'att-htdung',
      employeeId: 'emp-htdung',
      workDate,
      checkInAt: vnTime('2026-12-15', '17:14'),
      checkOutAt: null as Date | null,
      checkInLocationId: 'loc-kt',
      checkOutLocationId: null as string | null,
      status: 'LATE',
      approvalStatus: 'APPROVED' as const,
      exceptionType: null,
      approvalUpdate: null,
      manualWorkScheduleId: null,
      manualWorkScheduleName: null,
      latePenaltyWaived: false,
      approvalReviewedAt: null,
      deviceInfo: null,
      sessions: [
        {
          id: 'sess-htdung-1',
          sequence: 1,
          checkInAt: vnTime('2026-12-15', '17:14'),
          checkOutAt: null as Date | null,
          checkInLocationId: 'loc-kt',
          checkOutLocationId: null as string | null,
          source: 'ACTUAL_PUNCH',
          editedById: null,
          editedAt: null,
        },
      ],
    };

    const correctionRow: Record<string, unknown> = {
      id: 'corr-htdung-1',
      employeeId: 'emp-htdung',
      attendanceId: 'att-htdung',
      requestType: 'MISSED_PUNCH',
      workDate,
      workScheduleId: null,
      workSchedule: null,
      branchId: 'br-kt',
      branch: branchKT,
      branchLocationId: 'loc-kt',
      branchLocation: locKT,
      secondBranchId: null,
      secondBranch: null,
      secondBranchLocationId: null,
      secondBranchLocation: null,
      proposedCheckIn: null,
      proposedCheckOut: vnTime('2026-12-15', '22:00'),
      proposedCheckIn2: null,
      proposedCheckOut2: null,
      overtimeMinutes: null,
      overtimeApprovedMinutes: null,
      reason: 'Quên chấm ra cuối ca',
      evidencePhotoUrl: 'att/ev-1.jpg',
      evidencePhotoUrls: ['att/ev-1.jpg'],
      status: 'PENDING',
      reviewedById: null,
      reviewedAt: null,
      reviewNote: null,
      createdAt: new Date('2026-12-16T08:00:00Z'),
      updatedAt: new Date('2026-12-16T08:00:00Z'),
      employee: { id: 'emp-htdung', fullName: 'Hoa Trung Dũng', employeeNo: 'HTDung' },
      history: [],
    };

    const attendanceUpdateSpy = vi.fn();
    const attendanceUpsertSpy = vi.fn();
    const sessionUpdateSpy = vi.fn();
    const sessionCreateSpy = vi.fn();
    const workRosterUpsertSpy = vi.fn();

    const prismaMock = {
      companySetting: {
        findUnique: vi.fn(async () => ({
          timezone: 'Asia/Ho_Chi_Minh',
          workUnitMode: 'DAILY',
          latePenaltyPerMinute: 0,
          missingPunchPenalty: 50000,
          weekendDays: [0, 6],
        })),
      },
      timesheetPeriod: { findFirst: vi.fn(async () => null) },
      payrollPeriod: { findFirst: vi.fn(async () => null) },
      payslip: { findFirst: vi.fn(async () => null) },
      employmentTypePolicy: { findMany: vi.fn(async () => []) },
      employee: {
        findMany: vi.fn(async () => [
          {
            id: 'emp-htdung',
            employmentType: 'FULL_TIME',
            joinDate: utcDate('2025-01-01'),
            exitDate: null,
            terminatedAt: null,
          },
        ]),
      },
      attendance: {
        findUnique: vi.fn(async () => attendanceRow),
        findMany: vi.fn(async () => [attendanceRow]),
        update: attendanceUpdateSpy,
        upsert: attendanceUpsertSpy,
      },
      attendanceSession: {
        update: sessionUpdateSpy,
        create: sessionCreateSpy,
      },
      attendanceCorrectionRequest: {
        findUnique: vi.fn(async () => correctionRow),
        findUniqueOrThrow: vi.fn(async () => correctionRow),
        findMany: vi.fn(async ({ where }: { where?: { status?: unknown } }) => {
          if (where?.status === 'APPROVED') {
            return correctionRow.status === 'APPROVED' ? [correctionRow] : [];
          }
          if (
            where?.status &&
            typeof where.status === 'object' &&
            'in' in (where.status as Record<string, unknown>)
          ) {
            const list = (where.status as { in: string[] }).in;
            return list.includes(String(correctionRow.status)) ? [correctionRow] : [];
          }
          return [correctionRow];
        }),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          Object.assign(correctionRow, data);
          return correctionRow;
        }),
      },
      attendanceCorrectionHistory: { create: vi.fn(async () => ({ id: 'h-1' })) },
      attendanceExceptionRequest: { findMany: vi.fn(async () => []) },
      leaveRequest: { findMany: vi.fn(async () => []) },
      employeeDailySchedule: {
        findMany: vi.fn(async () => [
          {
            employeeId: 'emp-htdung',
            workDate,
            scheduleName: shiftToi.name,
            workSchedule: shiftToi,
            segments: [
              { startTime: '17:00', endTime: '22:00', branchId: 'br-kt', branch: branchKT },
            ],
          },
        ]),
      },
      employeeScheduleOverride: { findMany: vi.fn(async () => []) },
      employeeWorkScheduleAssignment: { findMany: vi.fn(async () => []) },
      workRosterMonth: { findMany: vi.fn(async () => [{ monthStart: utcDate('2026-12-01') }]) },
      branchLocation: { findMany: vi.fn(async () => [locKT]) },
      workSchedule: { findMany: vi.fn(async () => [shiftToi]) },
      branch: { findMany: vi.fn(async () => [branchKT]) },
      companyHoliday: { findMany: vi.fn(async () => []) },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prismaMock)),
    } as unknown as PrismaService;

    const resolver = new EffectiveAttendanceResolver(prismaMock);
    const service = new AttendanceService(
      prismaMock,
      createBaseStorageMock(),
      createBaseAuditMock(),
      {} as FaceService,
      {} as ScheduleResolverService,
      { upsertDay: workRosterUpsertSpy } as unknown as WorkRosterService,
      createBaseNotifyMock(),
      undefined,
      undefined,
      resolver,
    );
    const calculator = new DailyAttendanceCalculator(prismaMock, resolver);

    // Phase A: Manager APPROVES MISSED_PUNCH (proposed Out 22:00)
    await service.reviewCorrectionRequest(
      'corr-htdung-1',
      { decision: 'APPROVED', note: 'OK' },
      { actorId: 'mgr-1' },
    );

    // Hard Invariant 1: ZERO writes to Attendance, AttendanceSession, or WorkRoster!
    expect(attendanceUpdateSpy).not.toHaveBeenCalled();
    expect(attendanceUpsertSpy).not.toHaveBeenCalled();
    expect(sessionUpdateSpy).not.toHaveBeenCalled();
    expect(sessionCreateSpy).not.toHaveBeenCalled();
    expect(workRosterUpsertSpy).not.toHaveBeenCalled();

    const approvedResolved = await resolver.resolveSingle('emp-htdung', '2026-12-15', {
      timezone: 'Asia/Ho_Chi_Minh',
    });
    expect(approvedResolved.actual.checkInAt).toBe(vnTime('2026-12-15', '17:14').toISOString());
    expect(approvedResolved.actual.checkOutAt).toBeNull();
    expect(approvedResolved.actual.punchCompleteness).toBe('PARTIAL');

    expect(approvedResolved.effective.checkInAt).toBe(vnTime('2026-12-15', '17:14').toISOString());
    expect(approvedResolved.effective.checkOutAt).toBe(vnTime('2026-12-15', '22:00').toISOString());
    expect(approvedResolved.effective.punchCompleteness).toBe('COMPLETE');
    expect(approvedResolved.effective.hasApprovedOverlay).toBe(true);
    expect(approvedResolved.appliedSources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: 'CORRECTION',
          domain: 'PUNCH_TIME',
          requestId: 'corr-htdung-1',
          requestType: 'MISSED_PUNCH',
        }),
      ]),
    );

    const calcApproved = (
      await calculator.calculateRange({
        employeeIds: ['emp-htdung'],
        startDate: '2026-12-15',
        endDate: '2026-12-15',
        timezone: 'Asia/Ho_Chi_Minh',
      })
    ).get('emp-htdung')![0];
    expect(calcApproved.missingPunch).toBe(false);
    expect(calcApproved.regularWorkedMinutes).toBe(286); // 17:14 -> 22:00 = 4h46m = 286m

    // Phase B: Manager clicks "Duyệt lại" (CANCEL_APPROVAL)
    await service.reviewCorrectionRequest(
      'corr-htdung-1',
      { decision: 'CANCEL_APPROVAL', note: 'Kiểm tra lại' },
      { actorId: 'mgr-1' },
    );
    expect(attendanceUpdateSpy).not.toHaveBeenCalled();
    expect(sessionUpdateSpy).not.toHaveBeenCalled();

    const reopenedResolved = await resolver.resolveSingle('emp-htdung', '2026-12-15', {
      timezone: 'Asia/Ho_Chi_Minh',
    });
    expect(reopenedResolved.actual.checkOutAt).toBeNull();
    expect(reopenedResolved.actual.punchCompleteness).toBe('PARTIAL');
    expect(reopenedResolved.effective.checkOutAt).toBeNull();
    expect(reopenedResolved.effective.punchCompleteness).toBe('PARTIAL');
    expect(reopenedResolved.effective.hasApprovedOverlay).toBe(false);
    expect(reopenedResolved.appliedSources).toHaveLength(0);

    const calcReopened = (
      await calculator.calculateRange({
        employeeIds: ['emp-htdung'],
        startDate: '2026-12-15',
        endDate: '2026-12-15',
        timezone: 'Asia/Ho_Chi_Minh',
      })
    ).get('emp-htdung')![0];
    expect(calcReopened.missingPunch).toBe(true);
    expect(calcReopened.regularWorkedMinutes).toBe(0);
  });

  // =========================================================================
  // SCENARIO 2: Non-APPROVED statuses (PENDING, NEEDS_MORE_INFO, REJECTED, WITHDRAWN) ignored 100%
  // =========================================================================
  it('Scenario 2: ignores PENDING, NEEDS_MORE_INFO, REJECTED, and WITHDRAWN requests 100% on effective layer', () => {
    const resolved = resolveAttendanceDayFromInputs({
      employeeId: 'emp-2',
      workDate: '2026-12-15',
      timezone: 'Asia/Ho_Chi_Minh',
      attendance: {
        id: 'att-2',
        employeeId: 'emp-2',
        workDate: utcDate('2026-12-15'),
        checkInAt: vnTime('2026-12-15', '08:15'),
        checkOutAt: null,
        approvalStatus: 'APPROVED',
        status: 'LATE',
        sessions: [
          {
            id: 's-2',
            sequence: 1,
            checkInAt: vnTime('2026-12-15', '08:15'),
            checkOutAt: null,
            source: 'ACTUAL_PUNCH',
          },
        ],
      },
      correctionRequests: [
        {
          id: 'c-pending',
          employeeId: 'emp-2',
          workDate: '2026-12-15',
          requestType: 'MISSED_PUNCH',
          status: 'PENDING',
          proposedCheckOut: vnTime('2026-12-15', '17:00'),
        },
        {
          id: 'c-more',
          employeeId: 'emp-2',
          workDate: '2026-12-15',
          requestType: 'LATE_ARRIVAL',
          status: 'NEEDS_MORE_INFO',
        },
        {
          id: 'c-rejected',
          employeeId: 'emp-2',
          workDate: '2026-12-15',
          requestType: 'OVERTIME',
          status: 'REJECTED',
          overtimeApprovedMinutes: 90,
        },
        {
          id: 'c-withdrawn',
          employeeId: 'emp-2',
          workDate: '2026-12-15',
          requestType: 'EARLY_LEAVE',
          status: 'WITHDRAWN',
        },
      ],
      exceptionRequests: [
        {
          id: 'e-pending',
          employeeId: 'emp-2',
          workDate: '2026-12-15',
          exceptionType: 'MANUAL_ATTENDANCE',
          isManualAttendance: true,
          status: 'PENDING',
          proposedCheckOut: vnTime('2026-12-15', '18:00'),
        },
      ],
      leaveRequests: [
        {
          id: 'l-pending',
          employeeId: 'emp-2',
          status: 'PENDING',
          startDate: '2026-12-15',
          endDate: '2026-12-15',
          leaveType: { name: 'Nghỉ phép năm', isPaid: true },
        },
        {
          id: 'l-withdrawn',
          employeeId: 'emp-2',
          status: 'WITHDRAWN',
          startDate: '2026-12-15',
          endDate: '2026-12-15',
          leaveType: { name: 'Nghỉ ốm', isPaid: true },
        },
      ],
    });

    expect(resolved.effective.hasApprovedOverlay).toBe(false);
    expect(resolved.appliedSources).toHaveLength(0);
    expect(resolved.effective.checkOutAt).toBeNull();
    expect(resolved.effective.hasApprovedLeave).toBe(false);
    expect(resolved.effective.latePenaltyWaived).toBe(false);
    expect(resolved.effective.earlyLeavePenaltyWaived).toBe(false);
    expect(resolved.effective.overtimeApprovedMinutes).toBe(0);
  });

  // =========================================================================
  // SCENARIO 3: ADMIN_EDIT + APPROVED request -> APPROVED wins on effective; CANCEL_APPROVAL reverts to ADMIN_EDIT
  // =========================================================================
  it('Scenario 3 (e9450 priority): APPROVED request overrides ADMIN_EDIT on effective, and reopening reverts to ADMIN_EDIT', () => {
    const baseInput = {
      employeeId: 'emp-3',
      workDate: '2026-12-16',
      timezone: 'Asia/Ho_Chi_Minh',
      attendance: {
        id: 'att-3',
        employeeId: 'emp-3',
        workDate: utcDate('2026-12-16'),
        checkInAt: vnTime('2026-12-16', '08:00'),
        checkOutAt: vnTime('2026-12-16', '17:00'),
        approvalStatus: 'APPROVED' as const,
        status: 'PRESENT',
        sessions: [
          {
            id: 's-admin-1',
            sequence: 1,
            checkInAt: vnTime('2026-12-16', '08:00'),
            checkOutAt: vnTime('2026-12-16', '17:00'),
            source: 'ADMIN_EDIT' as const,
            editedById: 'admin-1',
            editedAt: new Date('2026-12-16T10:00:00Z'),
          },
        ],
      },
    };

    const withApproved = resolveAttendanceDayFromInputs({
      ...baseInput,
      correctionRequests: [
        {
          id: 'corr-override-admin',
          employeeId: 'emp-3',
          workDate: '2026-12-16',
          requestType: 'MISSED_PUNCH',
          status: 'APPROVED',
          proposedCheckOut: vnTime('2026-12-16', '18:30'),
          reviewedAt: new Date('2026-12-16T12:00:00Z'),
        },
      ],
    });

    expect(withApproved.actual.hasAdminEdit).toBe(true);
    expect(withApproved.actual.checkOutAt).toBe(vnTime('2026-12-16', '17:00').toISOString());
    expect(withApproved.effective.checkInAt).toBe(vnTime('2026-12-16', '08:00').toISOString());
    expect(withApproved.effective.checkOutAt).toBe(vnTime('2026-12-16', '18:30').toISOString());
    expect(withApproved.effective.sessions[0].checkOutOverriddenByRequestId).toBe(
      'corr-override-admin',
    );

    // After CANCEL_APPROVAL -> status is PENDING
    const afterCancel = resolveAttendanceDayFromInputs({
      ...baseInput,
      correctionRequests: [
        {
          id: 'corr-override-admin',
          employeeId: 'emp-3',
          workDate: '2026-12-16',
          requestType: 'MISSED_PUNCH',
          status: 'PENDING',
          proposedCheckOut: vnTime('2026-12-16', '18:30'),
          reviewedAt: null,
        },
      ],
    });

    expect(afterCancel.effective.checkOutAt).toBe(vnTime('2026-12-16', '17:00').toISOString());
    expect(afterCancel.effective.hasApprovedOverlay).toBe(false);
    expect(afterCancel.actual.hasAdminEdit).toBe(true);
  });

  // =========================================================================
  // SCENARIO 4: Pending exception (OUTSIDE_GEOFENCE) NEVER drops valid shift on same day
  // =========================================================================
  it('Scenario 4: PENDING OUTSIDE_GEOFENCE exception writes only to AttendanceExceptionRequest and does NOT drop valid shift hours', async () => {
    const workDate = utcDate('2026-12-17');
    const splitShift = {
      id: 'ws-split',
      name: 'Ca gãy (08:00-12:00 / 17:00-21:00)',
      startTime: '08:00',
      endTime: '12:00',
      secondStartTime: '17:00',
      secondEndTime: '21:00',
    };
    const validAttendance = {
      id: 'att-4',
      employeeId: 'emp-4',
      workDate,
      checkInAt: vnTime('2026-12-17', '08:00'),
      checkOutAt: vnTime('2026-12-17', '12:00'),
      approvalStatus: 'APPROVED' as const,
      status: 'PRESENT',
      approvalEvidencePhotoUrls: [],
      approvalUpdate: null,
      sessions: [
        {
          id: 's-valid-1',
          sequence: 1,
          checkInAt: vnTime('2026-12-17', '08:00'),
          checkOutAt: vnTime('2026-12-17', '12:00'),
          source: 'ACTUAL_PUNCH',
        },
      ],
      _count: { sessions: 1 },
    };

    const createdExceptions: Array<Record<string, unknown>> = [];
    const attendanceUpdateSpy = vi.fn();
    const sessionCreateSpy = vi.fn();
    const sessionUpdateSpy = vi.fn();

    const prismaMock = {
      companySetting: {
        findUnique: vi.fn(async () => ({
          timezone: 'Asia/Ho_Chi_Minh',
          workUnitMode: 'HOURLY',
          latePenaltyPerMinute: 0,
          missingPunchPenalty: 0,
          weekendDays: [0, 6],
        })),
      },
      timesheetPeriod: { findFirst: vi.fn(async () => null) },
      payrollPeriod: { findFirst: vi.fn(async () => null) },
      payslip: { findFirst: vi.fn(async () => null) },
      employmentTypePolicy: { findMany: vi.fn(async () => []) },
      employee: {
        findFirst: vi.fn(async () => ({ id: 'emp-4', fullName: 'Nguyễn Văn B' })),
        findMany: vi.fn(async () => [
          {
            id: 'emp-4',
            employmentType: 'PART_TIME',
            joinDate: utcDate('2025-01-01'),
            exitDate: null,
            terminatedAt: null,
          },
        ]),
      },
      branchLocation: {
        findFirst: vi.fn(async () => ({ id: 'loc-1' })),
        findMany: vi.fn(async () => []),
      },
      attendance: {
        findUnique: vi.fn(async () => validAttendance),
        findFirst: vi.fn(async () => validAttendance),
        findMany: vi.fn(async () => [validAttendance]),
        update: attendanceUpdateSpy,
      },
      attendanceSession: {
        create: sessionCreateSpy,
        update: sessionUpdateSpy,
      },
      attendanceExceptionRequest: {
        findFirst: vi.fn(async () => null),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = { id: 'exc-geo-1', createdAt: new Date(), updatedAt: new Date(), ...data };
          createdExceptions.push(row);
          return row;
        }),
        findMany: vi.fn(async ({ where }: { where?: { status?: unknown } }) => {
          if (where?.status === 'APPROVED') return [];
          return createdExceptions;
        }),
      },
      attendanceIncidentCounter: { updateMany: vi.fn(async () => ({ count: 0 })) },
      attendanceCorrectionRequest: { findMany: vi.fn(async () => []) },
      leaveRequest: { findMany: vi.fn(async () => []) },
      employeeDailySchedule: {
        findMany: vi.fn(async () => [
          {
            employeeId: 'emp-4',
            workDate,
            scheduleName: splitShift.name,
            workSchedule: splitShift,
            segments: [
              { startTime: '08:00', endTime: '12:00' },
              { startTime: '17:00', endTime: '21:00' },
            ],
          },
        ]),
      },
      employeeScheduleOverride: { findMany: vi.fn(async () => []) },
      employeeWorkScheduleAssignment: { findMany: vi.fn(async () => []) },
      workRosterMonth: { findMany: vi.fn(async () => [{ monthStart: utcDate('2026-12-01') }]) },
      workSchedule: { findMany: vi.fn(async () => []) },
      branch: { findMany: vi.fn(async () => []) },
      companyHoliday: { findMany: vi.fn(async () => []) },
    } as unknown as PrismaService;

    const resolver = new EffectiveAttendanceResolver(prismaMock);
    const service = new AttendanceService(
      prismaMock,
      createBaseStorageMock(),
      createBaseAuditMock(),
      {} as FaceService,
      {} as ScheduleResolverService,
      {} as WorkRosterService,
      createBaseNotifyMock(),
      undefined,
      undefined,
      resolver,
    );
    const calculator = new DailyAttendanceCalculator(prismaMock, resolver);

    // Employee submits OUTSIDE_GEOFENCE REVIEW request while shift 1 is already valid
    await service.createApprovalRequest(
      {
        employeeId: 'emp-4',
        workDate: '2026-12-17',
        action: 'REVIEW',
        exceptionType: 'OUTSIDE_GEOFENCE',
        branchLocationId: 'loc-1',
        note: 'GPS bị nhảy vị trí ngoài bán kính cửa hàng',
        evidencePhotos: [VALID_PHOTO],
      },
      { actorId: 'user-4' },
      { requireEvidencePhoto: true },
    );

    // Valid Attendance row & sessions were NEVER mutated!
    expect(attendanceUpdateSpy).not.toHaveBeenCalled();
    expect(sessionCreateSpy).not.toHaveBeenCalled();
    expect(sessionUpdateSpy).not.toHaveBeenCalled();
    expect(createdExceptions).toHaveLength(1);
    expect(createdExceptions[0].status).toBe('PENDING');

    // DailyAttendanceCalculator MUST still count 240 worked minutes for valid shift 1!
    const day = (
      await calculator.calculateRange({
        employeeIds: ['emp-4'],
        startDate: '2026-12-17',
        endDate: '2026-12-17',
        timezone: 'Asia/Ho_Chi_Minh',
      })
    ).get('emp-4')![0];

    expect(day.regularWorkedMinutes).toBe(240);
    expect(day.workedMinutes).toBe(240);
    expect(day.hasPendingAttendance).toBe(true);
  });

  // =========================================================================
  // SCENARIO 5: Multiple independent APPROVED requests on same day do not overwrite each other
  // =========================================================================
  it('Scenario 5: LATE_ARRIVAL + EARLY_LEAVE + OVERTIME + SCHEDULE_CHANGE + Leave all APPROVED coexist cleanly across 4 domains', () => {
    const branchB2 = { id: 'br-2', code: 'B2', name: 'Cầu Giấy' };
    const shiftB2 = {
      id: 'ws-b2',
      name: 'Ca Hành chính (08:00-17:00)',
      startTime: '08:00',
      endTime: '17:00',
      secondStartTime: null,
      secondEndTime: null,
    };

    const resolved = resolveAttendanceDayFromInputs({
      employeeId: 'emp-5',
      workDate: '2026-12-18',
      timezone: 'Asia/Ho_Chi_Minh',
      attendance: {
        id: 'att-5',
        employeeId: 'emp-5',
        workDate: utcDate('2026-12-18'),
        checkInAt: vnTime('2026-12-18', '08:25'),
        checkOutAt: vnTime('2026-12-18', '16:40'),
        approvalStatus: 'APPROVED',
        status: 'LATE',
        sessions: [
          {
            id: 's-5',
            sequence: 1,
            checkInAt: vnTime('2026-12-18', '08:25'),
            checkOutAt: vnTime('2026-12-18', '16:40'),
            source: 'ACTUAL_PUNCH',
          },
        ],
      },
      correctionRequests: [
        {
          id: 'c-late',
          employeeId: 'emp-5',
          workDate: '2026-12-18',
          requestType: 'LATE_ARRIVAL',
          status: 'APPROVED',
          proposedCheckIn: vnTime('2026-12-18', '08:30'), // expected arrival — MUST NOT overwrite actual 08:25!
          reviewedAt: new Date('2026-12-18T02:00:00Z'),
        },
        {
          id: 'c-early',
          employeeId: 'emp-5',
          workDate: '2026-12-18',
          requestType: 'EARLY_LEAVE',
          status: 'APPROVED',
          proposedCheckOut: vnTime('2026-12-18', '16:30'), // MUST NOT overwrite actual 16:40!
          reviewedAt: new Date('2026-12-18T03:00:00Z'),
        },
        {
          id: 'c-ot',
          employeeId: 'emp-5',
          workDate: '2026-12-18',
          requestType: 'OVERTIME',
          status: 'APPROVED',
          overtimeMinutes: 60,
          overtimeApprovedMinutes: 45,
          reviewedAt: new Date('2026-12-18T04:00:00Z'),
        },
        {
          id: 'c-sched',
          employeeId: 'emp-5',
          workDate: '2026-12-18',
          requestType: 'SCHEDULE_CHANGE',
          status: 'APPROVED',
          workScheduleId: 'ws-b2',
          workSchedule: shiftB2,
          branchId: 'br-2',
          branch: branchB2,
          reviewedAt: new Date('2026-12-18T05:00:00Z'),
        },
      ],
      leaveRequests: [
        {
          id: 'l-5',
          employeeId: 'emp-5',
          status: 'APPROVED',
          startDate: '2026-12-18',
          endDate: '2026-12-18',
          leaveType: { name: 'Nghỉ phép năm', isPaid: true },
        },
      ],
    });

    // Actual punches NEVER faked by LATE_ARRIVAL or EARLY_LEAVE
    expect(resolved.actual.checkInAt).toBe(vnTime('2026-12-18', '08:25').toISOString());
    expect(resolved.actual.checkOutAt).toBe(vnTime('2026-12-18', '16:40').toISOString());
    expect(resolved.effective.checkInAt).toBe(vnTime('2026-12-18', '08:25').toISOString());
    expect(resolved.effective.checkOutAt).toBe(vnTime('2026-12-18', '16:40').toISOString());

    // All 4 domains applied cleanly without clobbering one another
    expect(resolved.effective.hasApprovedLeave).toBe(true);
    expect(resolved.effective.leaveTypeName).toBe('Nghỉ phép năm');
    expect(resolved.effective.schedule?.id).toBe('ws-b2');
    expect(resolved.effective.schedule?.source).toBe('APPROVED_REQUEST');
    expect(resolved.effective.branchId).toBe('br-2');
    expect(resolved.effective.latePenaltyWaived).toBe(true);
    expect(resolved.effective.earlyLeavePenaltyWaived).toBe(true);
    expect(resolved.effective.overtimeApprovedMinutes).toBe(45);
    expect(resolved.appliedSources.map((s) => s.domain)).toEqual(
      expect.arrayContaining(['LEAVE', 'SCHEDULE_BRANCH', 'PENALTY_OVERTIME']),
    );
  });

  // =========================================================================
  // SCENARIO 6: Mandatory >= 1 evidence photo for employee self-submit/self-edit,
  //             exempt for Manager creating/editing on behalf (via server RBAC)
  // =========================================================================
  it('Scenario 6 (e9450 evidence): blocks employee self-submit without photo for ALL types (Leave annual/personal, 6 incidents, 5 corrections, manual) and allows manager on-behalf without photo', async () => {
    const leaveTypesById: Record<
      string,
      { id: string; name: string; requiresDoc: boolean; defaultQuota: number; isActive: boolean }
    > = {
      'lt-annual': {
        id: 'lt-annual',
        name: 'Nghỉ phép năm',
        requiresDoc: false,
        defaultQuota: 12,
        isActive: true,
      },
      'lt-personal': {
        id: 'lt-personal',
        name: 'Nghỉ việc riêng',
        requiresDoc: false,
        defaultQuota: 5,
        isActive: true,
      },
    };

    const leavePrisma = {
      employee: {
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          fullName: 'NV Test',
        })),
      },
      leaveType: {
        findUnique: vi.fn(
          async ({ where }: { where: { id: string } }) => leaveTypesById[where.id] ?? null,
        ),
      },
      leaveRequest: {
        findFirst: vi.fn(async () => null),
        findMany: vi.fn(async () => []),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'lr-created',
          status: 'PENDING',
          createdAt: new Date(),
          updatedAt: new Date(),
          events: [],
          employee: {
            id: data.employeeId,
            fullName: 'NV Test',
            employeeNo: 'NV01',
            primaryBranchId: null,
            primaryBranch: null,
          },
          leaveType: leaveTypesById[String(data.leaveTypeId)],
          ...data,
        })),
      },
      leaveRequestEvent: { create: vi.fn(async () => ({ id: 'ev-1' })) },
      leaveBalance: {
        findUnique: vi.fn(async () => ({ allocated: 12, used: 0 })),
        upsert: vi.fn(async () => ({ allocated: 12, used: 0 })),
      },
      timesheetPeriod: { findFirst: vi.fn(async () => null) },
      payrollPeriod: { findFirst: vi.fn(async () => null) },
      payslip: { findFirst: vi.fn(async () => null) },
      companySetting: {
        findUnique: vi.fn(async () => ({
          timezone: 'Asia/Ho_Chi_Minh',
          retroactiveApprovalMaxDays: 0,
        })),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(leavePrisma)),
    } as unknown as PrismaService;
    // Allow getById after create
    (leavePrisma.leaveRequest as unknown as { findFirst: ReturnType<typeof vi.fn> }).findFirst = vi
      .fn()
      .mockImplementation(async ({ where }: { where?: { id?: string } }) =>
        where?.id === 'lr-created'
          ? {
              id: 'lr-created',
              employeeId: 'emp-target',
              leaveTypeId: 'lt-annual',
              startDate: utcDate('2026-12-20'),
              endDate: utcDate('2026-12-20'),
              reason: 'Nghỉ phép năm',
              documentUrl: null,
              evidencePhotoUrls: [],
              status: 'PENDING',
              createdAt: new Date(),
              updatedAt: new Date(),
              employee: {
                id: 'emp-target',
                fullName: 'NV Target',
                employeeNo: 'NV02',
                primaryBranchId: null,
                primaryBranch: null,
              },
              leaveType: leaveTypesById['lt-annual'],
              events: [],
            }
          : null,
      );

    const leaveService = new LeaveService(
      leavePrisma,
      createBaseStorageMock(),
      createBaseAuditMock(),
      createBaseNotifyMock(),
    );
    const leaveController = new LeaveController(leaveService);

    const employeeUser: RequestUser = {
      id: 'u-emp',
      email: 'emp@test.vn',
      roles: ['employee'],
      permissions: ['leave:create', 'attendance:create', 'attendance:read'],
      permissionScopes: { 'leave:create': 'SELF', 'attendance:create': 'SELF' },
      employeeId: 'emp-self',
    };
    const managerUser: RequestUser = {
      id: 'u-mgr',
      email: 'mgr@test.vn',
      roles: ['admin'],
      permissions: [
        'leave:create',
        'leave:approve',
        'attendance:create',
        'attendance:update',
        'attendance:review',
      ],
      permissionScopes: {
        'leave:approve': 'ALL',
        'attendance:update': 'ALL',
        'attendance:review': 'ALL',
      },
      employeeId: 'emp-mgr',
    };

    // 6a. LeaveRequest: Employee self-submit Nghỉ phép năm & Nghỉ việc riêng without photo -> 400!
    await expect(
      leaveController.create(
        {
          leaveTypeId: 'lt-annual',
          startDate: '2026-12-20',
          endDate: '2026-12-20',
          reason: 'Xin nghỉ phép năm',
        },
        employeeUser,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      leaveController.create(
        {
          leaveTypeId: 'lt-personal',
          startDate: '2026-12-21',
          endDate: '2026-12-21',
          reason: 'Xin nghỉ việc riêng',
        },
        employeeUser,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Manager submitting for THEMSELVES without photo -> STILL 400!
    await expect(
      leaveController.create(
        {
          employeeId: 'emp-mgr',
          leaveTypeId: 'lt-annual',
          startDate: '2026-12-20',
          endDate: '2026-12-20',
          reason: 'Tự nghỉ',
        },
        managerUser,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Manager creating ON BEHALF of another employee without photo -> ALLOWED!
    const createdLeaveOnBehalf = await leaveController.create(
      {
        employeeId: 'emp-target',
        leaveTypeId: 'lt-annual',
        startDate: '2026-12-20',
        endDate: '2026-12-20',
        reason: 'Quản lý tạo hộ',
      },
      managerUser,
    );
    expect(createdLeaveOnBehalf.id).toBe('lr-created');

    // 6b. Attendance incidents (all 6 types), 5 correction types, and MANUAL_ATTENDANCE
    const attPrisma = {
      companySetting: {
        findUnique: vi.fn(async () => ({
          timezone: 'Asia/Ho_Chi_Minh',
          retroactiveApprovalMaxDays: 0,
        })),
      },
      timesheetPeriod: { findFirst: vi.fn(async () => null) },
      payrollPeriod: { findFirst: vi.fn(async () => null) },
      payslip: { findFirst: vi.fn(async () => null) },
      employee: {
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          fullName: 'NV Test',
        })),
      },
      workSchedule: {
        findUnique: vi.fn(async () => ({
          id: 'ws-1',
          name: 'Ca Sáng',
          startTime: '08:00',
          endTime: '12:00',
          secondStartTime: null,
          secondEndTime: null,
        })),
      },
      branchLocation: { findFirst: vi.fn(async () => ({ id: 'loc-1', branchId: 'br-1' })) },
      branch: { findFirst: vi.fn(async () => ({ id: 'br-1', locations: [{ id: 'loc-1' }] })) },
      attendance: {
        findUnique: vi.fn(async () => null),
        findFirst: vi.fn(async () => null),
        findMany: vi.fn(async () => []),
      },
      attendanceCorrectionRequest: {
        findFirst: vi.fn(async () => null),
        findMany: vi.fn(async () => []),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'corr-on-behalf',
          status: 'PENDING',
          createdAt: new Date(),
          updatedAt: new Date(),
          history: [],
          employee: { id: data.employeeId, fullName: 'NV Target', employeeNo: 'NV02' },
          ...data,
        })),
      },
      attendanceCorrectionHistory: { create: vi.fn(async () => ({ id: 'ch-1' })) },
      attendanceExceptionRequest: {
        findFirst: vi.fn(async () => null),
        findMany: vi.fn(async () => []),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'exc-on-behalf',
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        })),
      },
      attendanceIncidentCounter: { updateMany: vi.fn(async () => ({ count: 0 })) },
      leaveRequest: { findMany: vi.fn(async () => []) },
      employeeDailySchedule: { findMany: vi.fn(async () => []) },
      employeeScheduleOverride: { findMany: vi.fn(async () => []) },
      employeeWorkScheduleAssignment: { findMany: vi.fn(async () => []) },
      workRosterMonth: { findMany: vi.fn(async () => []) },
    } as unknown as PrismaService;

    const attService = new AttendanceService(
      attPrisma,
      createBaseStorageMock(),
      createBaseAuditMock(),
      {} as FaceService,
      {} as ScheduleResolverService,
      {} as WorkRosterService,
      createBaseNotifyMock(),
    );
    const attController = new AttendanceController(
      attService,
      {} as SchedulesService,
      {} as WorkRosterService,
      leaveService,
    );

    // All 6 incident types self-submitted without photo -> 400!
    const incidentTypes = [
      'GPS_UNAVAILABLE',
      'GPS_PERMISSION_DENIED',
      'OUTSIDE_GEOFENCE',
      'CAMERA_PERMISSION_DENIED',
      'FACE_UNRECOGNIZED',
      'OTHER',
    ] as const;
    for (const exceptionType of incidentTypes) {
      await expect(
        attController.createApprovalRequest(
          {
            employeeId: 'emp-self',
            workDate: '2026-12-19',
            action: 'REVIEW',
            exceptionType,
            note: `Sự cố ${exceptionType} không kèm ảnh`,
            branchLocationId: [
              'GPS_UNAVAILABLE',
              'GPS_PERMISSION_DENIED',
              'OUTSIDE_GEOFENCE',
            ].includes(exceptionType)
              ? 'loc-1'
              : undefined,
            targetEmployeeId: exceptionType === 'FACE_UNRECOGNIZED' ? 'emp-self' : undefined,
          },
          employeeUser,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    }

    // MANUAL_ATTENDANCE self-submitted without photo or with invalid photo -> 400!
    await expect(
      attController.createManualRequest(
        {
          employeeId: 'emp-self',
          action: 'CHECK_IN',
          workScheduleId: 'ws-1',
          reason: 'Lỗi nhận diện không ảnh',
          photo: '',
        },
        employeeUser,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      attController.createManualRequest(
        {
          employeeId: 'emp-self',
          action: 'CHECK_IN',
          workScheduleId: 'ws-1',
          reason: 'Lỗi nhận diện ảnh rác',
          photo: 'not-a-valid-base64-image',
        },
        employeeUser,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    // EARLY_LEAVE correction self-submitted without photo -> 400!
    await expect(
      attController.createCorrectionRequest(
        {
          requestType: 'EARLY_LEAVE',
          workDate: '2026-12-19',
          proposedCheckOut: vnTime('2026-12-19', '16:00').toISOString(),
          reason: 'Xin về sớm có việc gia đình',
        },
        employeeUser,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Manager creating correction & manual attendance ON BEHALF without photo -> ALLOWED!
    const corrOnBehalf = await attController.createCorrectionRequest(
      {
        employeeId: 'emp-target',
        requestType: 'EARLY_LEAVE',
        workDate: '2026-12-19',
        proposedCheckOut: vnTime('2026-12-19', '16:00').toISOString(),
        reason: 'Quản lý tạo hộ đơn về sớm',
      },
      managerUser,
    );
    expect(corrOnBehalf.id).toBe('corr-on-behalf');

    const manualOnBehalf = await attController.createManualRequest(
      {
        employeeId: 'emp-target',
        action: 'CHECK_IN',
        workScheduleId: 'ws-1',
        reason: 'Quản lý tạo hộ chấm công thủ công',
      },
      managerUser,
    );
    expect(manualOnBehalf.id).toBe('exc-on-behalf');
  });

  // =========================================================================
  // SCENARIO 7: Cutepets-SAPO Integration (GET /integrations/attendance & /payroll)
  //             + CheckoutReminderService exclusion for APPROVED MISSED_PUNCH
  // =========================================================================
  it('Scenario 7: GET /integrations/attendance and GET /integrations/payroll reflect effective hours & branch from APPROVED requests', async () => {
    const workDate = utcDate('2026-12-15');
    const branch1 = { id: 'br-1', code: 'KT', name: 'Khâm Thiên' };
    const branch2 = { id: 'br-2', code: 'CG', name: 'Cầu Giấy' };
    const loc1 = { id: 'loc-1', branchId: 'br-1', branch: branch1 };
    const loc2 = { id: 'loc-2', branchId: 'br-2', branch: branch2 };

    const rawAttendance = {
      id: 'att-sapo-1',
      employeeId: 'emp-sapo',
      workDate,
      checkInAt: vnTime('2026-12-15', '08:00'),
      checkOutAt: null,
      checkInLocationId: 'loc-1',
      checkOutLocationId: null,
      status: 'PRESENT',
      approvalStatus: 'APPROVED',
      exceptionType: null,
      approvalUpdate: null,
      manualWorkScheduleId: null,
      manualWorkScheduleName: null,
      latePenaltyWaived: false,
      approvalReviewedAt: null,
      deviceInfo: null,
      employee: { id: 'emp-sapo', employeeNo: 'NV99', fullName: 'Trần SAPO' },
      checkInLocation: { branch: branch1 },
      checkOutLocation: null,
      sessions: [
        {
          id: 's-sapo-1',
          sequence: 1,
          checkInAt: vnTime('2026-12-15', '08:00'),
          checkOutAt: null,
          checkInLocationId: 'loc-1',
          checkOutLocationId: null,
          source: 'ACTUAL_PUNCH',
          editedById: null,
          editedAt: null,
        },
      ],
    };

    const approvedCorrection = {
      id: 'corr-sapo-1',
      employeeId: 'emp-sapo',
      workDate,
      requestType: 'MISSED_PUNCH',
      status: 'APPROVED',
      branchId: 'br-2',
      branch: branch2,
      branchLocationId: 'loc-2',
      branchLocation: loc2,
      secondBranchId: null,
      secondBranch: null,
      secondBranchLocationId: null,
      secondBranchLocation: null,
      workScheduleId: null,
      workSchedule: null,
      proposedCheckIn: null,
      proposedCheckOut: vnTime('2026-12-15', '17:00'),
      proposedCheckIn2: null,
      proposedCheckOut2: null,
      overtimeMinutes: null,
      overtimeApprovedMinutes: null,
      reviewedAt: new Date('2026-12-16T01:00:00Z'),
      updatedAt: new Date('2026-12-16T01:00:00Z'),
      createdAt: new Date('2026-12-16T00:00:00Z'),
    };

    const prismaMock = {
      companySetting: { findUnique: vi.fn(async () => ({ timezone: 'Asia/Ho_Chi_Minh' })) },
      attendance: { findMany: vi.fn(async () => [rawAttendance]) },
      attendanceCorrectionRequest: {
        findMany: vi.fn(async ({ where }: { where?: { status?: unknown } }) =>
          where?.status === 'APPROVED' ? [approvedCorrection] : [],
        ),
      },
      attendanceExceptionRequest: { findMany: vi.fn(async () => []) },
      leaveRequest: { findMany: vi.fn(async () => []) },
      employeeDailySchedule: { findMany: vi.fn(async () => []) },
      employeeScheduleOverride: { findMany: vi.fn(async () => []) },
      employeeWorkScheduleAssignment: { findMany: vi.fn(async () => []) },
      workRosterMonth: { findMany: vi.fn(async () => []) },
      branchLocation: { findMany: vi.fn(async () => [loc1, loc2]) },
      workSchedule: { findMany: vi.fn(async () => []) },
      branch: { findMany: vi.fn(async () => [branch1, branch2]) },
      payrollPeriod: {
        findMany: vi.fn(async () => [
          {
            id: 'pp-1',
            payrollMonth: '2026-12',
            status: 'OPEN',
            lockedAt: null,
            updatedAt: new Date(),
          },
        ]),
      },
      payslip: {
        findMany: vi.fn(async () => [
          {
            id: 'ps-1',
            idLabel: 'PS-001',
            payrollMonth: '2026-12',
            employeeId: 'emp-sapo',
            branchId: 'br-1',
            employeeNoSnapshot: 'NV99',
            fullNameSnapshot: 'Trần SAPO',
            employmentTypeSnapshot: 'FULL_TIME',
            branchNameSnapshot: 'Khâm Thiên',
            status: 'CONFIRMED',
            hoursPerWorkUnit: 8,
            standardWorkUnits: 26,
            regularHours: 9,
            overtimeHours: 0,
            overtimeWeightedHours: 0,
            totalHours: 9,
            actualWorkUnits: 1,
            probationDays: 0,
            officialDays: 1,
            probationPay: 0,
            officialPay: 500000,
            baseSalary: 10000000,
            seniorityAllowance: 0,
            responsibilityAllowance: 0,
            totalBaseSalary: 10000000,
            salaryByWorkUnits: 500000,
            attendanceBonus: 0,
            pointBonus: 0,
            salesBonus: 0,
            spaBonus: 0,
            hotelBonus: 0,
            holidayBonus: 0,
            otherBonus: 0,
            totalBonus: 0,
            grossPay: 500000,
            latePenalty: 0,
            earlyLeavePenalty: 0,
            missingPunchPenalty: 0,
            workPenalty: 0,
            workCompensationPenalty: 0,
            otherDeduction: 0,
            socialInsuranceApplies: false,
            socialInsuranceSalary: 0,
            socialInsuranceRate: 0,
            socialInsuranceDeduction: 0,
            socialInsuranceEmployerAmount: 0,
            advanceDeduction: 0,
            previousDebt: 0,
            totalDeductions: 0,
            netPay: 500000,
            paidAmount: 0,
            remainingDebtAmount: 0,
            isPartialPayment: false,
            paymentMethod: null,
            paymentNote: null,
            paidAt: null,
            confirmedAt: new Date(),
            calculatedAt: new Date(),
            updatedAt: new Date(),
            dailyBreakdown: [
              {
                date: '2026-12-15',
                attendanceId: 'att-sapo-1',
                workUnits: 1,
                payableHours: 9,
                regularHours: 9,
                overtimeHours: 0,
                dailyPay: 500000,
                missingPunch: false,
                hasApprovedLeave: false,
                attendanceApprovalStatus: 'APPROVED',
              },
            ],
            policySnapshot: null,
            branch: branch1,
            employee: {
              id: 'emp-sapo',
              employeeNo: 'NV99',
              fullName: 'Trần SAPO',
              jobTitle: 'Nhân viên',
              primaryBranchId: 'br-1',
              primaryBranch: branch1,
              position: { title: 'Nhân viên' },
              user: { roles: [] },
            },
          },
        ]),
      },
      payslipHistory: { findMany: vi.fn(async () => []) },
    } as unknown as PrismaService;

    const resolver = new EffectiveAttendanceResolver(prismaMock);
    const integrations = new IntegrationsService(
      prismaMock,
      createBaseAuditMock(),
      {} as never,
      undefined,
      undefined,
      resolver,
    );
    vi.spyOn(
      integrations as unknown as { authenticate: () => Promise<unknown> },
      'authenticate',
    ).mockResolvedValue({
      id: 'key-1',
      keyPrefix: 'sapo',
      branchIds: [],
      scopes: ['attendance:read', 'payroll:read'],
    });

    // 7a. GET /integrations/attendance returns effective checkOutAt (17:00) & effective branch (Cầu Giấy)
    const attFeed = await integrations.attendance('sapo.secret', '2026-12-15', '2026-12-15');
    expect(attFeed.items).toHaveLength(1);
    const attItem = attFeed.items[0] as unknown as {
      checkInAt: Date;
      checkOutAt: Date;
      checkInLocation: { branch: { id: string; name: string } };
      actual: { checkOutAt: string | null };
      effective: { checkOutAt: string | null; branchId: string | null };
    };
    expect(attItem.checkOutAt).toEqual(vnTime('2026-12-15', '17:00'));
    expect(attItem.checkInLocation.branch.id).toBe('br-2');
    expect(attItem.actual.checkOutAt).toBeNull();
    expect(attItem.effective.checkOutAt).toBe(vnTime('2026-12-15', '17:00').toISOString());

    // 7b. GET /integrations/payroll allocates P&L to effective branch Cầu Giấy (br-2) with effective checkout time!
    const payrollFeed = await integrations.payroll('sapo.secret', { payrollMonth: '2026-12' });
    expect(payrollFeed.payslips).toHaveLength(1);
    const psItem = payrollFeed.payslips[0];
    expect(psItem.dailyAttendance[0].checkOutAt).toBe(vnTime('2026-12-15', '17:00').toISOString());
    expect(psItem.dailyAttendance[0].branchId).toBe('br-2');
    expect(psItem.attendanceSummaryByBranch[0].branchId).toBe('br-2');
    expect(psItem.attendanceSummaryByBranch[0].allocationRatio).toBe(1);

    // 7c. CheckoutReminderService skips open actual session when APPROVED MISSED_PUNCH covers checkout
    const dispatchSpy = vi.fn(async () => [{ status: 'sent' }]);
    const reminderPrisma = {
      ...prismaMock,
      attendanceSession: {
        findMany: vi.fn(async () => [
          {
            id: 's-sapo-1',
            attendanceId: 'att-sapo-1',
            sequence: 1,
            checkInAt: vnTime('2026-12-15', '08:00'),
            checkOutAt: null,
            attendance: {
              ...rawAttendance,
              employee: { id: 'emp-sapo', userId: 'u-sapo', fullName: 'Trần SAPO', phone: null },
            },
          },
        ]),
      },
      employeeDailySchedule: {
        findMany: vi.fn(async () => [
          {
            employeeId: 'emp-sapo',
            workDate,
            scheduleName: 'Ca Hành chính',
            workSchedule: {
              id: 'ws-hc',
              name: 'Ca Hành chính',
              startTime: '08:00',
              endTime: '17:00',
              secondStartTime: null,
              secondEndTime: null,
            },
            segments: [{ startTime: '08:00', endTime: '17:00' }],
          },
        ]),
      },
      attendanceCheckoutReminderDispatch: { findMany: vi.fn(async () => []) },
    } as unknown as PrismaService;

    const reminderService = new AttendanceCheckoutReminderService(
      reminderPrisma,
      { dispatch: dispatchSpy } as never,
      new EffectiveAttendanceResolver(reminderPrisma),
    );
    const cycleResult = await reminderService.runOnce(vnTime('2026-12-15', '17:20'));
    expect(dispatchSpy).not.toHaveBeenCalled();
    expect(cycleResult.sent).toBe(0);
    expect(cycleResult.skipped).toBeGreaterThanOrEqual(1);
  });
});
