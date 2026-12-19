import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../../core/audit/audit.service';
import type { NotificationService } from '../../core/notification/notification.service';
import type { PrismaService } from '../../core/prisma/prisma.service';
import type { StorageService } from '../../core/storage/storage.service';
import { AttendanceService } from './attendance.service';
import { UpdateAttendanceSessionDto } from './dto/attendance.dto';
import { resolveAttendanceDayFromInputs } from './effective-attendance.resolver';
import type { FaceService } from './face.service';
import type { ScheduleResolverService } from './schedule-resolver.service';
import type { WorkRosterService } from './work-roster.service';

interface SessionRow {
  id: string;
  attendanceId: string;
  sequence: number;
  checkInAt: Date;
  checkOutAt: Date | null;
  checkInLocationId: string | null;
  checkOutLocationId: string | null;
  checkInLat: number | null;
  checkInLng: number | null;
  checkOutLat: number | null;
  checkOutLng: number | null;
  checkInAccuracyMeters: number | null;
  checkOutAccuracyMeters: number | null;
  checkInDistanceMeters: number | null;
  checkOutDistanceMeters: number | null;
  checkInPhotoUrl: string | null;
  checkOutPhotoUrl: string | null;
  source: 'ACTUAL_PUNCH' | 'ADMIN_EDIT' | 'LEGACY';
  editedById: string | null;
  editedAt: Date | null;
}

function createHarness(initialSessions: SessionRow[]) {
  const sessions = initialSessions.map((s) => ({ ...s }));
  const attendanceState: Record<string, unknown> = {
    id: 'att-1',
    employeeId: 'emp-1',
    workDate: new Date('2026-12-15T00:00:00.000Z'),
    manualWorkScheduleId: null,
    checkInAt: sessions[0]?.checkInAt ?? null,
    checkOutAt: [...sessions].reverse().find((s) => s.checkOutAt)?.checkOutAt ?? null,
    status: 'PRESENT',
  };

  const tx = {
    attendance: {
      findUniqueOrThrow: vi.fn(async () => attendanceState),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(attendanceState, data);
        return attendanceState;
      }),
    },
    attendanceSession: {
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Partial<SessionRow> }) => {
          const target = sessions.find((s) => s.id === where.id);
          if (!target) throw new Error('Session not found');
          Object.assign(target, data);
          return { ...target };
        },
      ),
      findMany: vi.fn(async () =>
        [...sessions].sort((a, b) => a.sequence - b.sequence).map((s) => ({ ...s })),
      ),
    },
    workSchedule: {
      findUnique: vi.fn(async () => ({ startTime: '17:00' })),
    },
  };

  const prisma = {
    attendanceSession: {
      findFirst: vi.fn(async ({ where }: { where: { id: string; attendanceId: string } }) => {
        const found = sessions.find(
          (s) => s.id === where.id && s.attendanceId === where.attendanceId,
        );
        if (!found) return null;
        return {
          ...found,
          attendance: {
            employeeId: attendanceState.employeeId as string,
            workDate: attendanceState.workDate as Date,
          },
        };
      }),
    },
    timesheetPeriod: {
      findFirst: vi.fn(async () => null),
    },
    payrollPeriod: {
      findFirst: vi.fn(async () => null),
    },
    payslip: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
    },
    companySetting: {
      findUnique: vi.fn(async () => ({ timezone: 'Asia/Ho_Chi_Minh' })),
    },
    employee: {
      findUnique: vi.fn(async () => ({ branchId: 'branch-1' })),
    },
    attendancePolicy: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async () => null),
    },
    branchLocation: {
      findMany: vi.fn(async () => []),
    },
    $transaction: vi.fn(async <T>(cb: (client: typeof tx) => Promise<T>) => cb(tx)),
  };

  const scheduleResolver = {
    resolve: vi.fn(async () => ({
      workSchedule: {
        id: 'sched-1',
        name: 'Ca 1 Khâm Thiên',
        startTime: '17:00',
        endTime: '22:00',
      },
    })),
  };

  const audit = { record: vi.fn(async () => undefined) };
  const service = new AttendanceService(
    prisma as unknown as PrismaService,
    {} as StorageService,
    audit as unknown as AuditService,
    {} as FaceService,
    scheduleResolver as unknown as ScheduleResolverService,
    {} as WorkRosterService,
    {} as NotificationService,
  );

  return { service, sessions, attendanceState, tx, audit };
}

describe('Attendance clear checkOut (Admin edit actual attendance)', () => {
  it('UpdateAttendanceSessionDto accepts explicit checkOutAt: null and rejects empty string ""', async () => {
    const nullDto = plainToInstance(UpdateAttendanceSessionDto, { checkOutAt: null });
    const nullErrors = await validate(nullDto);
    expect(nullErrors).toHaveLength(0);
    expect(nullDto.checkOutAt).toBeNull();

    const emptyDto = plainToInstance(UpdateAttendanceSessionDto, { checkOutAt: '' });
    const emptyErrors = await validate(emptyDto);
    expect(emptyErrors.length).toBeGreaterThan(0);

    const omittedDto = plainToInstance(UpdateAttendanceSessionDto, {});
    const omittedErrors = await validate(omittedDto);
    expect(omittedErrors).toHaveLength(0);
    expect(omittedDto.checkOutAt).toBeUndefined();
  });

  it('clears checkOutAt to null on a single session, marks ADMIN_EDIT, and resynchronizes attendance.checkOutAt to null', async () => {
    const { service, sessions, attendanceState } = createHarness([
      {
        id: 'sess-1',
        attendanceId: 'att-1',
        sequence: 1,
        checkInAt: new Date('2026-12-15T10:14:00.000Z'), // 17:14:00 +07:00
        checkOutAt: new Date('2026-12-15T15:00:00.000Z'), // 22:00:00 +07:00
        checkInLocationId: 'loc-1',
        checkOutLocationId: 'loc-1',
        checkInLat: 21.01,
        checkInLng: 105.83,
        checkOutLat: 21.01,
        checkOutLng: 105.83,
        checkInAccuracyMeters: 15,
        checkOutAccuracyMeters: 18,
        checkInDistanceMeters: 5,
        checkOutDistanceMeters: 6,
        checkInPhotoUrl: 'in.jpg',
        checkOutPhotoUrl: null,
        source: 'ACTUAL_PUNCH',
        editedById: null,
        editedAt: null,
      },
    ]);

    const updated = await service.updateSession(
      'att-1',
      'sess-1',
      { checkOutAt: null },
      { actorId: 'admin-1' },
    );

    expect(updated.checkOutAt).toBeNull();
    expect(updated.source).toBe('ADMIN_EDIT');
    expect(updated.editedById).toBe('admin-1');
    expect(updated.editedAt).toBeInstanceOf(Date);
    expect(sessions[0].checkOutAt).toBeNull();
    expect(sessions[0].checkOutLat).toBeNull();
    expect(sessions[0].checkOutLng).toBeNull();
    expect(attendanceState.checkOutAt).toBeNull();
    expect(attendanceState.status).toBe('LATE');
  });

  it('preserves other session checkOutAt on multi-session day and sets attendance.checkOutAt to null only when all sessions lack checkOutAt', async () => {
    const ca1Out = new Date('2026-12-15T05:00:00.000Z'); // 12:00 +07:00
    const { service, sessions, attendanceState } = createHarness([
      {
        id: 'sess-1',
        attendanceId: 'att-1',
        sequence: 1,
        checkInAt: new Date('2026-12-15T01:00:00.000Z'), // 08:00 +07:00
        checkOutAt: ca1Out,
        checkInLocationId: 'loc-1',
        checkOutLocationId: 'loc-1',
        checkInLat: null,
        checkInLng: null,
        checkOutLat: null,
        checkOutLng: null,
        checkInAccuracyMeters: null,
        checkOutAccuracyMeters: null,
        checkInDistanceMeters: null,
        checkOutDistanceMeters: null,
        checkInPhotoUrl: null,
        checkOutPhotoUrl: null,
        source: 'ACTUAL_PUNCH',
        editedById: null,
        editedAt: null,
      },
      {
        id: 'sess-2',
        attendanceId: 'att-1',
        sequence: 2,
        checkInAt: new Date('2026-12-15T10:14:00.000Z'), // 17:14 +07:00
        checkOutAt: new Date('2026-12-15T15:00:00.000Z'), // 22:00 +07:00
        checkInLocationId: 'loc-1',
        checkOutLocationId: 'loc-1',
        checkInLat: null,
        checkInLng: null,
        checkOutLat: null,
        checkOutLng: null,
        checkInAccuracyMeters: null,
        checkOutAccuracyMeters: null,
        checkInDistanceMeters: null,
        checkOutDistanceMeters: null,
        checkInPhotoUrl: null,
        checkOutPhotoUrl: null,
        source: 'ACTUAL_PUNCH',
        editedById: null,
        editedAt: null,
      },
    ]);

    // Clear Ca 2 checkOut -> Ca 2 is null, day checkOutAt syncs to Ca 1's valid checkOutAt
    await service.updateSession('att-1', 'sess-2', { checkOutAt: null }, { actorId: 'admin-1' });
    expect(sessions[1].checkOutAt).toBeNull();
    expect(sessions[0].checkOutAt).toEqual(ca1Out);
    expect(attendanceState.checkOutAt).toEqual(ca1Out);

    // Now also clear Ca 1 checkOut -> both sessions null, day checkOutAt becomes null
    await service.updateSession('att-1', 'sess-1', { checkOutAt: null }, { actorId: 'admin-1' });
    expect(sessions[0].checkOutAt).toBeNull();
    expect(sessions[1].checkOutAt).toBeNull();
    expect(attendanceState.checkOutAt).toBeNull();
  });

  it('keeps cleared checkOutAt as null in actual & effective even when a PENDING correction proposes 22:00:00', () => {
    const resolved = resolveAttendanceDayFromInputs({
      employeeId: 'emp-1',
      workDate: '2026-12-15',
      timezone: 'Asia/Ho_Chi_Minh',
      now: new Date('2026-12-16T03:00:00.000Z'),
      attendance: {
        id: 'att-1',
        employeeId: 'emp-1',
        workDate: new Date('2026-12-15T00:00:00.000Z'),
        checkInAt: new Date('2026-12-15T10:14:00.000Z'),
        checkOutAt: null,
        status: 'LATE',
        approvalStatus: 'APPROVED',
        sessions: [
          {
            id: 'sess-1',
            sequence: 1,
            checkInAt: new Date('2026-12-15T10:14:00.000Z'),
            checkOutAt: null,
            source: 'ADMIN_EDIT',
            editedById: 'admin-1',
            editedAt: new Date('2026-12-16T02:00:00.000Z'),
          },
        ],
      },
      scheduleOverride: {
        employeeId: 'emp-1',
        workDate: new Date('2026-12-15T00:00:00.000Z'),
        workSchedule: {
          id: 'sched-1',
          name: 'Ca 1 Khâm Thiên',
          startTime: '17:00',
          endTime: '22:00',
          secondStartTime: null,
          secondEndTime: null,
        },
      },
      correctionRequests: [
        {
          id: 'corr-pending-1',
          employeeId: 'emp-1',
          workDate: new Date('2026-12-15T00:00:00.000Z'),
          requestType: 'MISSED_PUNCH',
          status: 'PENDING',
          proposedCheckIn: new Date('2026-12-15T10:14:00.000Z'),
          proposedCheckOut: new Date('2026-12-15T15:00:00.000Z'),
        },
      ],
      pendingRequestIds: ['corr-pending-1'],
    });

    expect(resolved.actual.checkOutAt).toBeNull();
    expect(resolved.actual.sessions[0].checkOutAt).toBeNull();
    expect(resolved.actual.sessions[0].source).toBe('ADMIN_EDIT');
    expect(resolved.actual.punchCompleteness).toBe('PARTIAL');
    expect(resolved.effective.checkOutAt).toBeNull();
    expect(resolved.effective.sessions[0].checkOutAt).toBeNull();
    expect(resolved.effective.isForgotCheckout).toBe(true);
    expect(resolved.hasPendingRequest).toBe(true);
  });
});
