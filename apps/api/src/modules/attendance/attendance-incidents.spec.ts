import { vi } from 'vitest';
import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { SchedulesService } from './schedules.service';
import { WorkRosterService } from './work-roster.service';

interface CounterRow {
  id: string;
  employeeId: string;
  workDate: Date;
  incidentType: string;
  failureCount: number;
  appliesTo: string | null;
  branchId: string | null;
  branchLocationId: string | null;
  workScheduleId: string | null;
  lastFailedAt: Date;
  lastErrorDetail: unknown;
  resetAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function createHarness() {
  const counters = new Map<string, CounterRow>();
  let attendanceRow: {
    id: string;
    employeeId: string;
    workDate: Date;
    checkInAt: Date | null;
    checkOutAt: Date | null;
    approvalStatus: string;
    exceptionType: string | null;
    approvalRequestNote: string | null;
    approvalUpdate: unknown;
    approvalEvidencePhotoUrls: string[];
    manualWorkScheduleId: string | null;
    manualWorkScheduleName: string | null;
    status: string;
    sessions: Array<{
      id: string;
      sequence: number;
      checkInAt: Date;
      checkOutAt: Date | null;
      checkInLocationId?: string | null;
      checkOutLocationId?: string | null;
      checkInLat?: number | null;
      checkInLng?: number | null;
      checkInAccuracyMeters?: number | null;
      checkInDistanceMeters?: number | null;
      checkInPhotoUrl?: string | null;
    }>;
    _count: { sessions: number };
  } | null = null;
  const createdApprovals: Array<Record<string, unknown>> = [];
  const createdCorrections: Array<Record<string, unknown>> = [];

  const counterKey = (employeeId: string, workDate: Date, incidentType: string) =>
    `${employeeId}::${workDate.toISOString().slice(0, 10)}::${incidentType}`;

  const schedule = {
    id: 'sched-hc',
    name: 'Ca Hành Chính',
    startTime: '08:00',
    endTime: '17:00',
    secondStartTime: null,
    secondEndTime: null,
  };

  const branch = {
    id: 'branch-nk',
    name: 'Nguyễn Khang',
    isActive: true,
    locations: [
      {
        id: 'loc-nk',
        code: 'LOC-NK',
        name: 'Cửa hàng Nguyễn Khang',
        branchId: 'branch-nk',
        latitude: 21.0285,
        longitude: 105.8048,
        radiusMeters: 100,
        allowRemote: false,
        isActive: true,
        branch: { id: 'branch-nk', name: 'Nguyễn Khang' },
      },
    ],
  };

  const employee = {
    id: 'emp-1',
    employeeNo: 'NV001',
    fullName: 'Nguyễn Văn A',
    primaryBranchId: 'branch-nk',
    primaryBranch: { id: 'branch-nk', name: 'Nguyễn Khang' },
  };

  const companySetting = {
    id: 'default',
    timezone: 'Asia/Ho_Chi_Minh',
    faceRecognitionEnabled: true,
    livenessMode: 'NONE',
    faceDuplicateThreshold: 0.43,
    overtimeTriggerMinutes: 15,
    auditRetentionDays: 90,
  };

  const prisma = {
    companySetting: {
      findUnique: vi.fn().mockResolvedValue(companySetting),
    },
    timesheetPeriod: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    employee: {
      findFirst: vi
        .fn()
        .mockImplementation(async ({ where }: { where: { id: string } }) =>
          where.id === employee.id ? employee : null,
        ),
      findUnique: vi
        .fn()
        .mockImplementation(async ({ where }: { where: { id: string } }) =>
          where.id === employee.id ? employee : null,
        ),
    },
    employeeDailySchedule: {
      findUnique: vi.fn().mockResolvedValue({
        employeeId: employee.id,
        workSchedule: schedule,
        segments: [
          {
            sequence: 1,
            branchId: branch.id,
            branch: { id: branch.id, name: branch.name },
          },
        ],
      }),
    },
    employeeBranchAssignment: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    workSchedule: {
      findUnique: vi
        .fn()
        .mockImplementation(async ({ where }: { where: { id: string } }) =>
          where.id === schedule.id ? schedule : null,
        ),
    },
    branch: {
      findMany: vi.fn().mockResolvedValue([branch]),
      findFirst: vi
        .fn()
        .mockImplementation(async ({ where }: { where: { id: string } }) =>
          where.id === branch.id ? branch : null,
        ),
    },
    branchLocation: {
      findMany: vi.fn().mockResolvedValue(branch.locations),
      findFirst: vi
        .fn()
        .mockImplementation(async ({ where }: { where: { id?: string; branchId?: string } }) => {
          if (where.id) return branch.locations.find((l) => l.id === where.id) ?? null;
          if (where.branchId)
            return branch.locations.find((l) => l.branchId === where.branchId) ?? null;
          return null;
        }),
    },
    attendance: {
      findUnique: vi
        .fn()
        .mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
          if (!attendanceRow) return null;
          if (where.id && attendanceRow.id !== where.id) return null;
          return attendanceRow;
        }),
      findFirst: vi.fn().mockImplementation(async () => attendanceRow),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
        attendanceRow = {
          id: 'att-1',
          employeeId: String(data.employeeId),
          workDate: data.workDate as Date,
          checkInAt: (data.checkInAt as Date) ?? null,
          checkOutAt: (data.checkOutAt as Date) ?? null,
          approvalStatus: String(data.approvalStatus ?? 'APPROVED'),
          exceptionType: (data.exceptionType as string | null) ?? null,
          approvalRequestNote: (data.approvalRequestNote as string | null) ?? null,
          approvalUpdate: data.approvalUpdate ?? null,
          approvalEvidencePhotoUrls: (data.approvalEvidencePhotoUrls as string[]) ?? [],
          manualWorkScheduleId: (data.manualWorkScheduleId as string | null) ?? null,
          manualWorkScheduleName: (data.manualWorkScheduleName as string | null) ?? null,
          status: String(data.status ?? 'PRESENT'),
          sessions: [],
          _count: { sessions: 0 },
        };
        if (attendanceRow.approvalStatus === 'PENDING') {
          createdApprovals.push({ ...attendanceRow });
        }
        return attendanceRow;
      }),
      update: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
        attendanceRow = {
          ...attendanceRow!,
          ...data,
        } as NonNullable<typeof attendanceRow>;
        if (attendanceRow.approvalStatus === 'PENDING') {
          createdApprovals.push({ ...attendanceRow });
        }
        return attendanceRow;
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    attendanceSession: {
      create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
        const session = {
          id: `sess-${(attendanceRow?.sessions.length ?? 0) + 1}`,
          sequence: Number(data.sequence ?? 1),
          checkInAt: data.checkInAt as Date,
          checkOutAt: (data.checkOutAt as Date) ?? null,
          checkInLocationId: (data.checkInLocationId as string | null) ?? null,
          checkOutLocationId: (data.checkOutLocationId as string | null) ?? null,
        };
        if (attendanceRow) {
          attendanceRow.sessions.unshift(session);
          attendanceRow._count.sessions = attendanceRow.sessions.length;
        }
        return session;
      }),
      update: vi
        .fn()
        .mockImplementation(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const found = attendanceRow?.sessions.find((s) => s.id === where.id);
            if (found) {
              Object.assign(found, data);
            }
            return found;
          },
        ),
      findMany: vi.fn().mockResolvedValue([]),
    },
    attendanceCorrectionRequest: {
      create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
        createdCorrections.push(data);
        return { id: `corr-${createdCorrections.length}`, ...data };
      }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    attendanceExceptionRequest: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
        createdApprovals.push(data);
        return {
          id: `exc-${createdApprovals.length}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
      }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    attendanceIncidentCounter: {
      findUnique: vi.fn().mockImplementation(
        async ({
          where,
        }: {
          where: {
            employeeId_workDate_incidentType: {
              employeeId: string;
              workDate: Date;
              incidentType: string;
            };
          };
        }) => {
          const { employeeId, workDate, incidentType } = where.employeeId_workDate_incidentType;
          return counters.get(counterKey(employeeId, workDate, incidentType)) ?? null;
        },
      ),
      upsert: vi.fn().mockImplementation(
        async ({
          where,
          create,
          update,
        }: {
          where: {
            employeeId_workDate_incidentType: {
              employeeId: string;
              workDate: Date;
              incidentType: string;
            };
          };
          create: Partial<CounterRow>;
          update: Partial<CounterRow>;
        }) => {
          const { employeeId, workDate, incidentType } = where.employeeId_workDate_incidentType;
          const key = counterKey(employeeId, workDate, incidentType);
          const prev = counters.get(key);
          const now = new Date();
          const row: CounterRow = prev
            ? { ...prev, ...update, updatedAt: now }
            : {
                id: `inc-${counters.size + 1}`,
                employeeId,
                workDate,
                incidentType,
                failureCount: create.failureCount ?? 1,
                appliesTo: create.appliesTo ?? null,
                branchId: create.branchId ?? null,
                branchLocationId: create.branchLocationId ?? null,
                workScheduleId: create.workScheduleId ?? null,
                lastFailedAt: create.lastFailedAt ?? now,
                lastErrorDetail: create.lastErrorDetail ?? null,
                resetAt: create.resetAt ?? null,
                createdAt: now,
                updatedAt: now,
              };
          counters.set(key, row);
          return row;
        },
      ),
      findMany: vi.fn().mockImplementation(
        async ({
          where,
        }: {
          where: {
            employeeId: string;
            workDate: Date;
            failureCount?: { gt: number };
            incidentType?: string;
          };
        }) => {
          const targetIso = where.workDate.toISOString().slice(0, 10);
          return [...counters.values()]
            .filter((row) => {
              if (row.employeeId !== where.employeeId) return false;
              if (row.workDate.toISOString().slice(0, 10) !== targetIso) return false;
              if (
                where.failureCount?.gt !== undefined &&
                row.failureCount <= where.failureCount.gt
              ) {
                return false;
              }
              if (where.incidentType && row.incidentType !== where.incidentType) {
                return false;
              }
              return true;
            })
            .sort((a, b) => b.lastFailedAt.getTime() - a.lastFailedAt.getTime());
        },
      ),
      updateMany: vi.fn().mockImplementation(
        async ({
          where,
          data,
        }: {
          where: {
            employeeId: string;
            workDate: Date;
            incidentType?: string;
            failureCount?: { gt: number };
          };
          data: Partial<CounterRow>;
        }) => {
          const targetIso = where.workDate.toISOString().slice(0, 10);
          let count = 0;
          for (const [key, row] of counters.entries()) {
            if (row.employeeId !== where.employeeId) continue;
            if (row.workDate.toISOString().slice(0, 10) !== targetIso) continue;
            if (where.incidentType && row.incidentType !== where.incidentType) continue;
            if (where.failureCount?.gt !== undefined && row.failureCount <= where.failureCount.gt) {
              continue;
            }
            counters.set(key, { ...row, ...data, updatedAt: new Date() });
            count += 1;
          }
          return { count };
        },
      ),
    },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => Promise<unknown>) =>
    cb(prisma),
  );

  const storage = {
    putBase64Image: vi.fn().mockResolvedValue('attendance/emp-1/photo.jpg'),
    remove: vi.fn().mockResolvedValue(undefined),
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const face = {
    loadEmbeddings: vi.fn().mockResolvedValue([[1, 0, 0, 0]]),
  };
  const scheduleResolver = {
    resolve: vi.fn().mockResolvedValue({ workSchedule: schedule }),
  };
  const workRoster = {};
  const notifications = {
    notifyPermission: vi.fn().mockResolvedValue(undefined),
  };

  const service = new AttendanceService(
    prisma as unknown as ConstructorParameters<typeof AttendanceService>[0],
    storage as unknown as ConstructorParameters<typeof AttendanceService>[1],
    audit as unknown as ConstructorParameters<typeof AttendanceService>[2],
    face as unknown as ConstructorParameters<typeof AttendanceService>[3],
    scheduleResolver as unknown as ConstructorParameters<typeof AttendanceService>[4],
    workRoster as unknown as ConstructorParameters<typeof AttendanceService>[5],
    notifications as unknown as ConstructorParameters<typeof AttendanceService>[6],
  );

  const controller = new AttendanceController(
    service,
    {} as unknown as SchedulesService,
    {} as unknown as WorkRosterService,
  );

  return {
    service,
    controller,
    prisma,
    face,
    counters,
    createdApprovals,
    createdCorrections,
    getAttendanceRow: () => attendanceRow,
    setAttendanceRow: (row: typeof attendanceRow) => {
      attendanceRow = row;
    },
  };
}

const selfUser: RequestUser = {
  id: 'user-emp-1',
  email: 'emp1@nexus.local',
  roles: ['employee'],
  permissions: ['attendance:read', 'attendance:create'],
  permissionScopes: { 'attendance:read': 'SELF', 'attendance:create': 'ALL' },
  employeeId: 'emp-1',
};

describe('Attendance incident counters & 3-strike approval suggestions', () => {
  it('suggests prefilled approval only at 3rd attempt and NEVER auto-creates any approval request', async () => {
    const h = createHarness();
    const t1 = new Date('2026-12-05T01:18:00.000Z'); // 08:18 VN
    const t2 = new Date('2026-12-05T01:19:00.000Z'); // 08:19 VN
    const t3 = new Date('2026-12-05T01:20:00.000Z'); // 08:20 VN

    const first = await h.service.recordAttendanceIncident(
      'emp-1',
      {
        incidentType: 'GPS_PERMISSION_DENIED',
        appliesTo: 'CHECK_IN',
        attemptKey: 'try-1',
        errorMessage: 'Trình duyệt bị chặn quyền truy cập vị trí',
      },
      { now: t1 },
    );
    expect(first.failureCount).toBe(1);
    expect(first.threshold).toBe(3);
    expect(first.remainingAttempts).toBe(2);
    expect(first.deduplicated).toBe(false);
    expect(first.suggestApprovalRequest).toBe(false);
    expect(first.prefill).toBeNull();

    const second = await h.service.recordAttendanceIncident(
      'emp-1',
      {
        incidentType: 'GPS_PERMISSION_DENIED',
        appliesTo: 'CHECK_IN',
        attemptKey: 'try-2',
        errorMessage: 'Trình duyệt bị chặn quyền truy cập vị trí',
      },
      { now: t2 },
    );
    expect(second.failureCount).toBe(2);
    expect(second.remainingAttempts).toBe(1);
    expect(second.suggestApprovalRequest).toBe(false);
    expect(second.prefill).toBeNull();

    const third = await h.service.recordAttendanceIncident(
      'emp-1',
      {
        incidentType: 'GPS_PERMISSION_DENIED',
        appliesTo: 'CHECK_IN',
        attemptKey: 'try-3',
        errorMessage: 'Trình duyệt bị chặn quyền truy cập vị trí',
      },
      { now: t3 },
    );
    expect(third.failureCount).toBe(3);
    expect(third.remainingAttempts).toBe(0);
    expect(third.deduplicated).toBe(false);
    expect(third.suggestApprovalRequest).toBe(true);
    expect(third.prefill).toEqual({
      source: 'ATTENDANCE',
      requestType: 'GPS_PERMISSION_DENIED',
      incidentType: 'GPS_PERMISSION_DENIED',
      incidentLabel: 'Chưa cấp quyền GPS',
      workDate: '2026-12-05',
      appliesTo: 'CHECK_IN',
      workScheduleId: 'sched-hc',
      workScheduleName: 'Ca Hành Chính',
      startTime: '08:00',
      endTime: '17:00',
      secondStartTime: null,
      secondEndTime: null,
      isSplitShift: false,
      branchId: 'branch-nk',
      branchName: 'Nguyễn Khang',
      branchLocationId: 'loc-nk',
      branchLocationName: 'Cửa hàng Nguyễn Khang',
      targetEmployeeId: null,
      proposedTime: '08:20',
      proposedDateTime: '2026-12-05T01:20:00.000Z',
      proposedCheckIn: '2026-12-05T01:20:00.000Z',
      proposedCheckOut: null,
      reason:
        'Chấm công vào ngày 05/12/2026 lúc 08:20 gặp sự cố 3 lần liên tiếp: Chưa cấp quyền GPS (Trình duyệt bị chặn quyền truy cập vị trí).',
    });

    // Critical requirement: backend MUST NOT auto-create any approval or correction request
    expect(h.createdApprovals).toHaveLength(0);
    expect(h.createdCorrections).toHaveLength(0);
    expect(h.prisma.attendance.create).not.toHaveBeenCalled();
  });

  it('prevents double-counting via both attemptKey and <1200ms automatic double-fire window', async () => {
    const h = createHarness();
    const base = new Date('2026-12-05T01:30:00.000Z');

    // Layer 1: same attemptKey even 5 seconds later -> deduplicated
    const a1 = await h.service.recordAttendanceIncident(
      'emp-1',
      {
        incidentType: 'CAMERA_PERMISSION_DENIED',
        appliesTo: 'CHECK_IN',
        attemptKey: 'click-uuid-1',
      },
      { now: base },
    );
    expect(a1.failureCount).toBe(1);
    expect(a1.deduplicated).toBe(false);

    const a1Dup = await h.service.recordAttendanceIncident(
      'emp-1',
      {
        incidentType: 'CAMERA_PERMISSION_DENIED',
        appliesTo: 'CHECK_IN',
        attemptKey: 'click-uuid-1',
      },
      { now: new Date(base.getTime() + 5000) },
    );
    expect(a1Dup.failureCount).toBe(1);
    expect(a1Dup.deduplicated).toBe(true);

    // Different attemptKey even 100ms later -> counts immediately!
    const a2 = await h.service.recordAttendanceIncident(
      'emp-1',
      {
        incidentType: 'CAMERA_PERMISSION_DENIED',
        appliesTo: 'CHECK_IN',
        attemptKey: 'click-uuid-2',
      },
      { now: new Date(base.getTime() + 100) },
    );
    expect(a2.failureCount).toBe(2);
    expect(a2.deduplicated).toBe(false);

    // Layer 2: no attemptKey within <1200ms -> deduplicated
    const w1 = await h.service.recordAttendanceIncident(
      'emp-1',
      {
        incidentType: 'GPS_UNAVAILABLE',
        appliesTo: 'CHECK_IN',
      },
      { now: base },
    );
    expect(w1.failureCount).toBe(1);
    expect(w1.deduplicated).toBe(false);

    const w1Dup = await h.service.recordAttendanceIncident(
      'emp-1',
      {
        incidentType: 'GPS_UNAVAILABLE',
        appliesTo: 'CHECK_IN',
      },
      { now: new Date(base.getTime() + 800) },
    );
    expect(w1Dup.failureCount).toBe(1);
    expect(w1Dup.deduplicated).toBe(true);

    // >= 1200ms later without attemptKey -> increments to 2
    const w2 = await h.service.recordAttendanceIncident(
      'emp-1',
      {
        incidentType: 'GPS_UNAVAILABLE',
        appliesTo: 'CHECK_IN',
      },
      { now: new Date(base.getTime() + 1500) },
    );
    expect(w2.failureCount).toBe(2);
    expect(w2.deduplicated).toBe(false);
  });

  it('counts independently per incidentType on the same day and exposes accurate status endpoint', async () => {
    const h = createHarness();
    const now = new Date('2026-12-05T02:00:00.000Z');

    await h.service.recordAttendanceIncident(
      'emp-1',
      { incidentType: 'OUTSIDE_GEOFENCE', appliesTo: 'CHECK_IN', attemptKey: 'g1' },
      { now },
    );
    await h.service.recordAttendanceIncident(
      'emp-1',
      { incidentType: 'OUTSIDE_GEOFENCE', appliesTo: 'CHECK_IN', attemptKey: 'g2' },
      { now },
    );
    await h.service.recordAttendanceIncident(
      'emp-1',
      { incidentType: 'FACE_UNRECOGNIZED', appliesTo: 'CHECK_IN', attemptKey: 'f1' },
      { now },
    );

    const midStatus = await h.controller.attendanceIncidentStatus(
      { workDate: '2026-12-05' },
      selfUser,
    );
    expect(midStatus.items).toHaveLength(2);
    expect(midStatus.suggestions).toHaveLength(0);
    expect(midStatus.eligibleIncidentTypes).toEqual([]);

    // 3rd OUTSIDE_GEOFENCE triggers suggestion ONLY for OUTSIDE_GEOFENCE
    const g3 = await h.service.recordAttendanceIncident(
      'emp-1',
      {
        incidentType: 'OUTSIDE_GEOFENCE',
        appliesTo: 'CHECK_IN',
        attemptKey: 'g3',
        distanceMeters: 245,
        radiusMeters: 100,
      },
      { now },
    );
    expect(g3.suggestApprovalRequest).toBe(true);
    expect(g3.prefill?.incidentType).toBe('OUTSIDE_GEOFENCE');
    expect(g3.prefill?.reason).toContain('245m');
    expect(g3.prefill?.reason).toContain('100m');

    const afterStatus = await h.controller.attendanceIncidentStatus(
      { workDate: '2026-12-05' },
      selfUser,
    );
    expect(afterStatus.suggestions).toHaveLength(1);
    expect(afterStatus.eligibleIncidentTypes).toEqual(['OUTSIDE_GEOFENCE']);
  });

  it('auto-records server-side OUTSIDE_GEOFENCE and FACE_UNRECOGNIZED in checkIn, attaches incident to HttpException, and resets all counters on successful checkIn', async () => {
    const h = createHarness();
    const ctx = { actorId: 'user-emp-1' };

    // 3 OUTSIDE_GEOFENCE failures via checkIn (coords ~1km away from branch-nk)
    let lastErrorResponse: Record<string, unknown> | null = null;
    for (let i = 1; i <= 3; i += 1) {
      try {
        await h.service.checkIn(
          {
            employeeId: 'emp-1',
            embedding: [1, 0, 0, 0],
            lat: 21.0385,
            lng: 105.8048,
            accuracyMeters: 15,
            attemptKey: `geo-${i}`,
          },
          ctx,
        );
        expect.unreachable('Expected ForbiddenException');
      } catch (err) {
        expect(err).toBeInstanceOf(ForbiddenException);
        lastErrorResponse = (err as ForbiddenException).getResponse() as Record<string, unknown>;
      }
    }

    const geoIncident = lastErrorResponse?.incident as Record<string, unknown>;
    expect(geoIncident).toBeDefined();
    expect(geoIncident.incidentType).toBe('OUTSIDE_GEOFENCE');
    expect(geoIncident.failureCount).toBe(3);
    expect(geoIncident.suggestApprovalRequest).toBe(true);
    expect((geoIncident.prefill as Record<string, unknown>)?.branchLocationId).toBe('loc-nk');
    expect((geoIncident.prefill as Record<string, unknown>)?.appliesTo).toBe('CHECK_IN');

    // 3 FACE_UNRECOGNIZED failures via checkIn (mismatched embedding -> UnauthorizedException)
    let faceErrorResponse: Record<string, unknown> | null = null;
    for (let i = 1; i <= 3; i += 1) {
      try {
        await h.service.checkIn(
          {
            employeeId: 'emp-1',
            embedding: [0, 0, 0, 1], // distance > 0.43
            lat: 21.0285,
            lng: 105.8048,
            accuracyMeters: 10,
            attemptKey: `face-${i}`,
          },
          ctx,
        );
        expect.unreachable('Expected UnauthorizedException');
      } catch (err) {
        expect(err).toBeInstanceOf(UnauthorizedException);
        faceErrorResponse = (err as UnauthorizedException).getResponse() as Record<string, unknown>;
      }
    }
    const faceIncident = faceErrorResponse?.incident as Record<string, unknown>;
    expect(faceIncident.incidentType).toBe('FACE_UNRECOGNIZED');
    expect(faceIncident.failureCount).toBe(3);
    expect(faceIncident.suggestApprovalRequest).toBe(true);
    expect((faceIncident.prefill as Record<string, unknown>)?.targetEmployeeId).toBe('emp-1');

    // Verify both suggestions currently active and NO approval was auto-created
    const beforeReset = await h.service.getAttendanceIncidentStatus('emp-1');
    expect(beforeReset.suggestions).toHaveLength(2);
    expect(h.createdApprovals).toHaveLength(0);

    // Now succeed checkIn (inside geofence, matching embedding) -> resets ALL counters for today!
    const checkedIn = await h.service.checkIn(
      {
        employeeId: 'emp-1',
        embedding: [1, 0, 0, 0],
        lat: 21.0285,
        lng: 105.8048,
        accuracyMeters: 10,
      },
      ctx,
    );
    expect(checkedIn.id).toBe('att-1');

    const afterReset = await h.service.getAttendanceIncidentStatus('emp-1');
    expect(afterReset.items).toEqual([]);
    expect(afterReset.suggestions).toEqual([]);
    expect(afterReset.eligibleIncidentTypes).toEqual([]);

    // Afternoon check-out incident infers CHECK_OUT automatically and restarts count at 1
    const afternoon = await h.service.recordAttendanceIncident('emp-1', {
      incidentType: 'GPS_UNAVAILABLE',
      attemptKey: 'checkout-try-1',
    });
    expect(afternoon.failureCount).toBe(1);
    expect(afternoon.appliesTo).toBe('CHECK_OUT');
    expect(afternoon.suggestApprovalRequest).toBe(false);

    // Missing lat/lng on checkOut -> BadRequestException with GPS_UNAVAILABLE count = 2
    try {
      await h.service.checkOut(
        {
          employeeId: 'emp-1',
          embedding: [1, 0, 0, 0],
          attemptKey: 'checkout-try-2',
        },
        ctx,
      );
      expect.unreachable('Expected BadRequestException');
    } catch (err) {
      expect(err).toBeInstanceOf(BadRequestException);
      const body = (err as BadRequestException).getResponse() as Record<string, unknown>;
      expect((body.incident as Record<string, unknown>).failureCount).toBe(2);
      expect((body.incident as Record<string, unknown>).appliesTo).toBe('CHECK_OUT');
    }

    // Successful checkOut resets the counter back to 0!
    await h.service.checkOut(
      {
        employeeId: 'emp-1',
        embedding: [1, 0, 0, 0],
        lat: 21.0285,
        lng: 105.8048,
        accuracyMeters: 10,
      },
      ctx,
    );
    const afterCheckOut = await h.service.getAttendanceIncidentStatus('emp-1');
    expect(afterCheckOut.items).toEqual([]);
  });

  it('resets specific incidentType counter after employee explicitly submits approval request from prefill', async () => {
    const h = createHarness();
    const now = new Date('2026-12-05T01:40:00.000Z');

    let prefillState;
    for (let i = 1; i <= 3; i += 1) {
      prefillState = await h.service.recordAttendanceIncident(
        'emp-1',
        {
          incidentType: 'GPS_PERMISSION_DENIED',
          appliesTo: 'CHECK_IN',
          attemptKey: `sub-${i}`,
          errorMessage: 'Không cấp quyền vị trí',
        },
        { now },
      );
    }
    expect(prefillState?.suggestApprovalRequest).toBe(true);
    const prefill = prefillState!.prefill!;

    // Employee explicitly reviews prefill and submits approval request
    await h.service.createApprovalRequest(
      {
        employeeId: 'emp-1',
        workDate: prefill.workDate,
        action: 'REVIEW',
        exceptionType: prefill.incidentType,
        appliesTo: prefill.appliesTo,
        workScheduleId: prefill.workScheduleId ?? undefined,
        branchLocationId: prefill.branchLocationId ?? undefined,
        proposedCheckIn: prefill.proposedCheckIn ?? undefined,
        note: prefill.reason,
        evidencePhotos: ['data:image/jpeg;base64,/9j/4AAQ'],
      },
      { actorId: 'user-emp-1' },
    );

    expect(h.createdApprovals).toHaveLength(1);
    const afterSubmit = await h.service.getAttendanceIncidentStatus('emp-1', {
      workDate: '2026-12-05',
    });
    expect(afterSubmit.suggestions).toEqual([]);
    expect(afterSubmit.eligibleIncidentTypes).toEqual([]);
  });

  it('rejects incident endpoints for users without linked employeeId or attendance permissions', () => {
    const h = createHarness();
    const unlinkedUser: RequestUser = {
      id: 'user-admin',
      email: 'admin@nexus.local',
      roles: ['admin'],
      permissions: ['attendance:read', 'attendance:create'],
      isSuperAdmin: true,
    };
    const noPermUser: RequestUser = {
      id: 'user-guest',
      email: 'guest@nexus.local',
      roles: [],
      permissions: [],
      employeeId: 'emp-1',
    };

    expect(() =>
      h.controller.recordAttendanceIncident({ incidentType: 'GPS_UNAVAILABLE' }, unlinkedUser),
    ).toThrow(ForbiddenException);
    expect(() => h.controller.attendanceIncidentStatus({}, unlinkedUser)).toThrow(
      ForbiddenException,
    );
    expect(() => h.controller.attendanceIncidentStatus({}, noPermUser)).toThrow(ForbiddenException);
  });
});
