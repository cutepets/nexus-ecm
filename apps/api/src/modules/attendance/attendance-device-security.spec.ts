import { ForbiddenException } from '@nestjs/common';
import { vi } from 'vitest';
import {
  assertNotMockLocation,
  extractDeviceSecurity,
  mergeAttendanceDeviceInfo,
  MOCK_LOCATION_BLOCK_MESSAGE,
} from './attendance-device-security.util';
import { AttendanceService } from './attendance.service';

describe('attendance-device-security & AttendanceService anti-fake-GPS / root flag', () => {
  const workDate = new Date('2026-12-13T00:00:00.000Z');

  function buildServiceHarness() {
    const savedAttendances: Array<Record<string, unknown>> = [];
    const tx = {
      attendance: {
        create: vi.fn().mockImplementation(async ({ data }) => {
          const row = {
            id: `att-${savedAttendances.length + 1}`,
            ...data,
            sessions: [],
          };
          savedAttendances.push(row);
          return row;
        }),
        update: vi.fn().mockImplementation(async ({ where, data }) => {
          const existing = savedAttendances.find((row) => row.id === where.id) ?? {
            id: where.id,
            status: 'PRESENT',
            workDate,
          };
          Object.assign(existing, data);
          return existing;
        }),
      },
      attendanceSession: {
        create: vi.fn().mockResolvedValue({ id: 'sess-1', sequence: 1 }),
        update: vi.fn().mockResolvedValue({ id: 'sess-1', sequence: 1 }),
      },
    };

    const prisma = {
      $transaction: vi
        .fn()
        .mockImplementation(async (fn: (client: typeof tx) => unknown) => fn(tx)),
      companySetting: {
        findUnique: vi.fn().mockResolvedValue({
          timezone: 'Asia/Ho_Chi_Minh',
          requireGps: false,
          faceRecognitionEnabled: false,
          livenessMode: 'NONE',
          latePenaltyPerMinute: 0,
          missingPunchPenalty: 0,
          overtimeTriggerMinutes: 60,
          workUnitMode: 'HALF_DAY',
        }),
      },
      employee: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'emp-1',
          fullName: 'Nguyen Van A',
          employeeNo: 'NV001',
          primaryBranchId: 'branch-1',
        }),
      },
      branchLocation: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      attendance: {
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
      },
      attendanceIncidentCounter: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      attendanceCorrectionRequest: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      employeeWorkScheduleAssignment: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      employeeDailySchedule: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      employeeScheduleOverride: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      leaveRequest: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      workSchedule: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      workRosterMonth: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      employmentTypePolicy: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    const storage = {
      putBase64Image: vi.fn().mockResolvedValue('attendance/emp-1/photo.jpg'),
      presignedDownload: vi.fn().mockResolvedValue('https://example.test/photo.jpg'),
    };
    const audit = {
      record: vi.fn().mockResolvedValue(undefined),
    };
    const schedules = {
      resolveForDate: vi.fn().mockResolvedValue(null),
      resolveForEmployeeOnDate: vi.fn().mockResolvedValue(null),
    };
    const workRoster = {
      list: vi.fn().mockResolvedValue({ entries: [] }),
    };

    const service = new AttendanceService(
      prisma as unknown as ConstructorParameters<typeof AttendanceService>[0],
      storage as unknown as ConstructorParameters<typeof AttendanceService>[1],
      audit as unknown as ConstructorParameters<typeof AttendanceService>[2],
      {} as ConstructorParameters<typeof AttendanceService>[3],
      schedules as unknown as ConstructorParameters<typeof AttendanceService>[4],
      workRoster as unknown as ConstructorParameters<typeof AttendanceService>[5],
      {} as ConstructorParameters<typeof AttendanceService>[6],
    );

    // Stub internal helpers unrelated to device security so unit tests stay focused.
    vi.spyOn(
      service as unknown as { resolveGeofence: (...args: unknown[]) => Promise<unknown> },
      'resolveGeofence',
    ).mockResolvedValue({ locationId: 'loc-1', distanceMeters: 12, reason: 'IN_RANGE' });
    vi.spyOn(
      service as unknown as { deriveStatus: (...args: unknown[]) => Promise<string> },
      'deriveStatus',
    ).mockResolvedValue('PRESENT');
    vi.spyOn(
      service as unknown as {
        resolveEffectiveScheduleForRecord: (...args: unknown[]) => Promise<unknown>;
      },
      'resolveEffectiveScheduleForRecord',
    ).mockResolvedValue(null);
    vi.spyOn(
      service as unknown as { hasApprovedLeaveOnDate: (...args: unknown[]) => Promise<boolean> },
      'hasApprovedLeaveOnDate',
    ).mockResolvedValue(false);
    vi.spyOn(
      service as unknown as { overtimeEligibility: (...args: unknown[]) => Promise<unknown> },
      'overtimeEligibility',
    ).mockResolvedValue({ canRequest: false, eligibleMinutes: 0 });
    vi.spyOn(
      service as unknown as { purgeExpiredAuditPhotos: () => Promise<void> },
      'purgeExpiredAuditPhotos',
    ).mockResolvedValue(undefined);

    return { service, prisma, tx, savedAttendances };
  }

  it('hard-blocks checkIn when isMock = true (flat or nested) without touching DB', async () => {
    const { service, tx } = buildServiceHarness();

    await expect(
      service.checkIn(
        {
          employeeId: 'emp-1',
          photo: 'data:image/jpeg;base64,/9j/4AAQ',
          lat: 21.0285,
          lng: 105.8542,
          accuracyMeters: 10,
          deviceInfo: {
            userAgent: 'NexusECMApp/1.0.0 (1)',
            isMock: true,
            isRooted: false,
          },
        },
        { actorId: 'user-1' },
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.checkIn(
        {
          employeeId: 'emp-1',
          photo: 'data:image/jpeg;base64,/9j/4AAQ',
          deviceInfo: {
            location: { isMock: true },
          },
        },
        { actorId: 'user-1' },
      ),
    ).rejects.toThrow(MOCK_LOCATION_BLOCK_MESSAGE);

    expect(tx.attendance.create).not.toHaveBeenCalled();
  });

  it('hard-blocks checkOut when isMock = true', async () => {
    const { service, tx } = buildServiceHarness();

    await expect(
      service.checkOut(
        {
          employeeId: 'emp-1',
          photo: 'data:image/jpeg;base64,/9j/4AAQ',
          deviceInfo: {
            isMockLocation: true,
          },
        },
        { actorId: 'user-1' },
      ),
    ).rejects.toThrow(ForbiddenException);

    expect(tx.attendance.update).not.toHaveBeenCalled();
  });

  it('allows normal checkIn when isMock = false and isRooted = false', async () => {
    const { service, tx } = buildServiceHarness();

    const result = await service.checkIn(
      {
        employeeId: 'emp-1',
        photo: 'data:image/jpeg;base64,/9j/4AAQ',
        lat: 21.0285,
        lng: 105.8542,
        accuracyMeters: 12,
        deviceInfo: {
          userAgent: 'NexusECMApp/1.0.0 (1)',
          isMock: false,
          isRooted: false,
          rootSignals: [],
          nativeVerified: true,
        },
      },
      { actorId: 'user-1' },
    );

    expect(tx.attendance.create).toHaveBeenCalledTimes(1);
    expect(result.isRootedDevice).toBe(false);
    expect(result.rootSignals).toEqual([]);
  });

  it('allows checkIn on rooted device (not blocked) and persists warning flag + signals', async () => {
    const { service, tx } = buildServiceHarness();

    const result = await service.checkIn(
      {
        employeeId: 'emp-1',
        photo: 'data:image/jpeg;base64,/9j/4AAQ',
        lat: 21.0285,
        lng: 105.8542,
        accuracyMeters: 15,
        deviceInfo: {
          userAgent: 'NexusECMApp/1.0.0 (1)',
          isMock: false,
          isRooted: true,
          rootSignals: ['su_binary', 'magisk_or_kernelsu'],
          nativeVerified: true,
        },
      },
      { actorId: 'user-1' },
    );

    expect(tx.attendance.create).toHaveBeenCalledTimes(1);
    const createdArg = tx.attendance.create.mock.calls[0][0].data;
    expect(extractDeviceSecurity(createdArg.deviceInfo)).toMatchObject({
      isMockLocation: false,
      isRooted: true,
      rootSignals: ['su_binary', 'magisk_or_kernelsu'],
    });
    expect(result.isRootedDevice).toBe(true);
    expect(result.rootSignals).toEqual(['su_binary', 'magisk_or_kernelsu']);
  });

  it('exposes root warning flag in attendance history and filters with rootedOnly=true', async () => {
    const { service, prisma } = buildServiceHarness();

    prisma.attendance.findMany.mockResolvedValue([
      {
        id: 'att-rooted',
        employeeId: 'emp-1',
        workDate,
        checkInAt: new Date('2026-12-13T01:00:00.000Z'),
        checkOutAt: new Date('2026-12-13T09:00:00.000Z'),
        status: 'PRESENT',
        livenessPassed: true,
        approvalStatus: 'APPROVED',
        exceptionType: null,
        approvalRequestNote: null,
        approvalUpdate: null,
        approvalEvidencePhotoUrls: [],
        manualWorkScheduleId: null,
        manualWorkScheduleName: null,
        latePenaltyWaived: false,
        deviceInfo: {
          isRooted: true,
          rootSignals: ['su_binary', 'test_keys'],
          security: { isRooted: true, rootSignals: ['su_binary', 'test_keys'] },
        },
        employee: {
          id: 'emp-1',
          fullName: 'Nguyen Root',
          employeeNo: 'NV001',
          employmentType: 'FULL_TIME',
        },
        sessions: [
          {
            id: 'sess-r1',
            sequence: 1,
            checkInAt: new Date('2026-12-13T01:00:00.000Z'),
            checkOutAt: new Date('2026-12-13T09:00:00.000Z'),
            checkInLocationId: null,
            checkOutLocationId: null,
            checkInPhotoUrl: null,
            checkOutPhotoUrl: null,
            checkOutUpdateCount: 0,
          },
        ],
      },
      {
        id: 'att-clean',
        employeeId: 'emp-2',
        workDate,
        checkInAt: new Date('2026-12-13T01:05:00.000Z'),
        checkOutAt: new Date('2026-12-13T09:05:00.000Z'),
        status: 'PRESENT',
        livenessPassed: true,
        approvalStatus: 'APPROVED',
        exceptionType: null,
        approvalRequestNote: null,
        approvalUpdate: null,
        approvalEvidencePhotoUrls: [],
        manualWorkScheduleId: null,
        manualWorkScheduleName: null,
        latePenaltyWaived: false,
        deviceInfo: {
          isRooted: false,
          rootSignals: [],
        },
        employee: {
          id: 'emp-2',
          fullName: 'Tran Clean',
          employeeNo: 'NV002',
          employmentType: 'FULL_TIME',
        },
        sessions: [
          {
            id: 'sess-c1',
            sequence: 1,
            checkInAt: new Date('2026-12-13T01:05:00.000Z'),
            checkOutAt: new Date('2026-12-13T09:05:00.000Z'),
            checkInLocationId: null,
            checkOutLocationId: null,
            checkInPhotoUrl: null,
            checkOutPhotoUrl: null,
            checkOutUpdateCount: 0,
          },
        ],
      },
    ]);

    const allRows = await service.list({ date: '2026-12-13' }, null, false);
    expect(allRows).toHaveLength(2);
    expect((allRows[0] as { isRootedDevice?: boolean }).isRootedDevice).toBe(false);
    expect((allRows[1] as { isRootedDevice?: boolean }).isRootedDevice).toBe(true);

    const rootedRows = await service.list({ date: '2026-12-13', rootedOnly: 'true' }, null, false);
    expect(rootedRows).toHaveLength(1);
    expect(rootedRows[0].id).toBe('att-rooted');
    expect((rootedRows[0] as { isRootedDevice?: boolean }).isRootedDevice).toBe(true);
    expect((rootedRows[0] as { rootSignals?: string[] }).rootSignals).toEqual([
      'su_binary',
      'test_keys',
    ]);
  });

  it('merges deviceInfo across check-in and check-out preserving root flag', () => {
    const merged = mergeAttendanceDeviceInfo(
      { isRooted: true, rootSignals: ['su_binary'] },
      { isRooted: false, userAgent: 'NexusECMApp/1.0.0 (1)' },
    );
    expect(extractDeviceSecurity(merged)).toMatchObject({
      isMockLocation: false,
      isRooted: true,
      rootSignals: ['su_binary'],
      checkedOnNativeApp: true,
    });
    expect(() => assertNotMockLocation(merged)).not.toThrow();
  });
});
