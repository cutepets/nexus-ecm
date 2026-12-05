import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@nexus/database';
import { RequestUser } from '../../common/decorators/current-user.decorator';
import { AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { StorageService } from '../../core/storage/storage.service';
import { TimesheetsService } from './timesheets.service';

const adminUser: RequestUser = {
  id: 'user-admin',
  email: 'admin@demo.local',
  roles: ['admin'],
  permissions: ['timesheet:read'],
  permissionScopes: { 'timesheet:read': 'ALL' },
  isSuperAdmin: true,
  employeeId: 'emp-admin',
};

const allScopeHrUser: RequestUser = {
  id: 'user-hr',
  email: 'hr@demo.local',
  roles: ['hr'],
  permissions: ['timesheet:read'],
  permissionScopes: { 'timesheet:read': 'ALL' },
  employeeId: 'emp-hr',
};

function makeBaseEntry(overrides: Record<string, unknown> = {}) {
  return {
    id: 'entry-1',
    periodId: 'period-1',
    employeeId: 'emp-1',
    workDate: new Date('2026-12-04T00:00:00.000Z'),
    attendanceId: 'att-1',
    scheduledMinutes: 480,
    workedMinutes: 510,
    roundedWorkMinutes: 510,
    workUnits: new Prisma.Decimal('1.0625'),
    lateMinutes: 15,
    earlyLeaveMinutes: 0,
    latePenalty: new Prisma.Decimal('0'),
    missingPunch: false,
    missingPunchPenalty: new Prisma.Decimal('0'),
    overtimeMinutes: 45,
    overtimeApprovedMinutes: 30,
    sourceSnapshot: {
      schedule: {
        id: 'sched-1',
        name: 'Ca hành chính',
        startTime: '08:00',
        endTime: '17:00',
        secondStartTime: null,
        secondEndTime: null,
      },
      attendanceId: 'att-1',
    },
    createdAt: new Date('2026-12-04T11:00:00.000Z'),
    updatedAt: new Date('2026-12-04T12:00:00.000Z'),
    period: {
      id: 'period-1',
      startDate: new Date('2026-11-26T00:00:00.000Z'),
      endDate: new Date('2026-12-25T00:00:00.000Z'),
      status: 'REVIEW' as const,
      lockedAt: null,
      reopenedAt: null,
      reopenReason: null,
    },
    employee: {
      id: 'emp-1',
      employeeNo: 'NV001',
      fullName: 'Nguyễn Văn An',
      jobTitle: 'Chuyên viên kỹ thuật',
      workStatus: 'PERMANENT',
      employmentType: 'FULL_TIME',
      primaryBranchId: 'branch-hcm',
      department: { id: 'dept-1', code: 'TECH', name: 'Kỹ thuật' },
      primaryBranch: { id: 'branch-hcm', code: 'HCM-Q1', name: 'Chi nhánh Quận 1' },
      branchAssignments: [
        {
          branchId: 'branch-hcm',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: null,
          branch: { id: 'branch-hcm', code: 'HCM-Q1', name: 'Chi nhánh Quận 1' },
        },
      ],
    },
    ...overrides,
  };
}

function makeHarness(config?: {
  entry?: ReturnType<typeof makeBaseEntry> | null;
  attendanceById?: Record<string, unknown> | null;
  attendanceByKey?: Record<string, unknown> | null;
  correctionRequests?: Array<Record<string, unknown>>;
  locations?: Array<Record<string, unknown>>;
  users?: Array<Record<string, unknown>>;
  auditLogs?: Array<Record<string, unknown>>;
}) {
  const entry = config && 'entry' in config ? config.entry : makeBaseEntry();
  const prisma = {
    timesheetEntry: {
      findUnique: jest.fn().mockResolvedValue(entry),
    },
    attendance: {
      findUnique: jest.fn(async ({ where }: { where: { id?: string; employeeId_workDate?: unknown } }) => {
        if (where.id) return config?.attendanceById ?? null;
        return config?.attendanceByKey ?? null;
      }),
    },
    attendanceCorrectionRequest: {
      findMany: jest.fn().mockResolvedValue(config?.correctionRequests ?? []),
    },
    branchLocation: {
      findMany: jest.fn().mockResolvedValue(config?.locations ?? []),
    },
    user: {
      findMany: jest.fn().mockResolvedValue(config?.users ?? []),
    },
    auditLog: {
      findMany: jest.fn().mockResolvedValue(config?.auditLogs ?? []),
    },
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const storage = {
    presignedDownload: jest.fn(async (key: string) => `https://signed.local/download?key=${encodeURIComponent(key)}`),
  };
  const service = new TimesheetsService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    storage as unknown as StorageService,
  );
  return { service, prisma, storage };
}

describe('TimesheetsService.getEntryDetail', () => {
  it('returns complete entry, attendance, chronological sessions, and correctionRequests with signed photo URLs and approvals', async () => {
    const attendanceRecord = {
      id: 'att-1',
      employeeId: 'emp-1',
      workDate: new Date('2026-12-04T00:00:00.000Z'),
      checkInAt: new Date('2026-12-04T01:15:00.000Z'), // 08:15+07:00
      checkOutAt: new Date('2026-12-04T10:45:00.000Z'), // 17:45+07:00
      checkInLat: 10.7769,
      checkInLng: 106.7009,
      checkOutLat: 10.777,
      checkOutLng: 106.701,
      checkInPhotoUrl: 'attendance/emp-1/in/photo-1.jpg',
      checkOutPhotoUrl: 'attendance/emp-1/out/photo-2.jpg',
      checkInLocationId: 'loc-1',
      checkOutLocationId: 'loc-1',
      checkInAccuracyMeters: 12.5,
      checkOutAccuracyMeters: 10.0,
      checkInDistanceMeters: 18.2,
      checkOutDistanceMeters: 15.0,
      geofenceReason: 'INSIDE_RADIUS',
      matchScore: 0.94,
      livenessPassed: true,
      livenessChallenge: 'SMILE',
      livenessPolicy: 'RANDOM',
      approvalStatus: 'APPROVED',
      exceptionType: 'LATE_ARRIVAL',
      approvalRequestNote: 'Kẹt xe đường Nguyễn Huệ',
      approvalUpdate: {
        items: [
          {
            type: 'LATE_ARRIVAL',
            decision: 'APPROVED',
            note: 'Miễn phạt đi muộn do mưa lớn',
          },
          {
            type: 'OVERTIME',
            decision: 'APPROVED',
            overtimeMinutes: 45,
            overtimeApprovedMinutes: 30,
          },
        ],
        manualReward: 100000,
      },
      approvalEvidencePhotoUrls: ['attendance/emp-1/approval-evidence/rain.jpg'],
      manualWorkScheduleId: null,
      manualWorkScheduleName: null,
      latePenaltyWaived: true,
      approvalReviewedAt: new Date('2026-12-04T11:30:00.000Z'),
      approvalReviewedById: 'user-mgr',
      approvalReviewNote: 'Đã duyệt miễn phạt và tăng ca 30 phút',
      status: 'LATE',
      createdAt: new Date('2026-12-04T01:15:05.000Z'),
      // Intentionally return unsorted sessions to verify chronological sorting
      sessions: [
        {
          id: 'sess-2',
          attendanceId: 'att-1',
          sequence: 2,
          checkInAt: new Date('2026-12-04T06:00:00.000Z'), // 13:00+07:00
          checkOutAt: new Date('2026-12-04T10:45:00.000Z'), // 17:45+07:00
          checkInLocationId: 'loc-1',
          checkOutLocationId: 'loc-2',
          checkInPhotoUrl: 'attendance/emp-1/in/s2.jpg',
          checkOutPhotoUrl: 'attendance/emp-1/out/s2.jpg',
          checkInLat: 10.7769,
          checkInLng: 106.7009,
          checkOutLat: 10.78,
          checkOutLng: 106.705,
          checkInAccuracyMeters: 11,
          checkOutAccuracyMeters: 9,
          checkInDistanceMeters: 14,
          checkOutDistanceMeters: 22,
          checkOutUpdateCount: 1,
          createdAt: new Date('2026-12-04T06:00:01.000Z'),
          updatedAt: new Date('2026-12-04T10:45:01.000Z'),
        },
        {
          id: 'sess-1',
          attendanceId: 'att-1',
          sequence: 1,
          checkInAt: new Date('2026-12-04T01:15:00.000Z'), // 08:15+07:00
          checkOutAt: new Date('2026-12-04T05:00:00.000Z'), // 12:00+07:00
          checkInLocationId: 'loc-1',
          checkOutLocationId: 'loc-1',
          checkInPhotoUrl: 'attendance/emp-1/in/s1.jpg',
          checkOutPhotoUrl: 'attendance/emp-1/out/s1.jpg',
          checkInLat: 10.7769,
          checkInLng: 106.7009,
          checkOutLat: 10.7769,
          checkOutLng: 106.7009,
          checkInAccuracyMeters: 12.5,
          checkOutAccuracyMeters: 12,
          checkInDistanceMeters: 18.2,
          checkOutDistanceMeters: 17,
          checkOutUpdateCount: 0,
          createdAt: new Date('2026-12-04T01:15:01.000Z'),
          updatedAt: new Date('2026-12-04T05:00:01.000Z'),
        },
      ],
    };

    const correctionRequests = [
      {
        id: 'corr-1',
        employeeId: 'emp-1',
        attendanceId: 'att-1',
        workDate: new Date('2026-12-04T00:00:00.000Z'),
        proposedCheckIn: new Date('2026-12-04T01:00:00.000Z'),
        proposedCheckOut: new Date('2026-12-04T10:45:00.000Z'),
        reason: 'Quên bấm chấm ra khi bàn giao ca',
        evidencePhotoUrl: 'attendance/emp-1/correction/ev-1.jpg',
        evidencePhotoUrls: ['attendance/emp-1/correction/ev-2.jpg'],
        status: 'APPROVED',
        reviewedById: 'user-mgr',
        reviewedAt: new Date('2026-12-04T11:40:00.000Z'),
        reviewNote: 'Đã đối chiếu camera quầy lễ tân',
        createdAt: new Date('2026-12-04T11:10:00.000Z'),
        updatedAt: new Date('2026-12-04T11:40:00.000Z'),
        history: [
          {
            id: 'hist-1',
            action: 'CREATED',
            actorId: 'user-emp-1',
            note: 'Quên bấm chấm ra khi bàn giao ca',
            snapshot: { proposedCheckOut: '2026-12-04T10:45:00.000Z' },
            createdAt: new Date('2026-12-04T11:10:00.000Z'),
          },
          {
            id: 'hist-2',
            action: 'APPROVED',
            actorId: 'user-mgr',
            note: 'Đã đối chiếu camera quầy lễ tân',
            snapshot: { statusBefore: 'PENDING', statusAfter: 'APPROVED' },
            createdAt: new Date('2026-12-04T11:40:00.000Z'),
          },
        ],
      },
    ];

    const locations = [
      {
        id: 'loc-1',
        code: 'LOC-Q1',
        name: 'Sảnh chính Q1',
        address: '123 Lê Lợi, Q1',
        branchId: 'branch-hcm',
        branch: { id: 'branch-hcm', code: 'HCM-Q1', name: 'Chi nhánh Quận 1' },
      },
      {
        id: 'loc-2',
        code: 'LOC-Q3',
        name: 'Cơ sở Q3',
        address: '45 Võ Văn Tần, Q3',
        branchId: 'branch-q3',
        branch: { id: 'branch-q3', code: 'HCM-Q3', name: 'Chi nhánh Quận 3' },
      },
    ];

    const users = [
      { id: 'user-mgr', fullName: 'Trần Quản Lý', email: 'manager@demo.local' },
      { id: 'user-emp-1', fullName: 'Nguyễn Văn An', email: 'an@demo.local' },
    ];

    const auditLogs = [
      {
        id: 'audit-1',
        action: 'APPROVE',
        after: {
          operation: 'APPROVE',
          approvalStatus: 'APPROVED',
          note: 'Đã duyệt miễn phạt và tăng ca 30 phút',
        },
        createdAt: new Date('2026-12-04T11:30:00.000Z'),
        actor: { id: 'user-mgr', fullName: 'Trần Quản Lý', email: 'manager@demo.local' },
      },
    ];

    const { service, prisma } = makeHarness({
      attendanceById: attendanceRecord,
      correctionRequests,
      locations,
      users,
      auditLogs,
    });

    const result = await service.getEntryDetail('entry-1', allScopeHrUser);

    expect(result.timezone).toBe('Asia/Ho_Chi_Minh');
    expect(result.workDate).toBe('2026-12-04');

    // Entry assertions
    expect(result.entry).toMatchObject({
      id: 'entry-1',
      periodId: 'period-1',
      employeeId: 'emp-1',
      attendanceId: 'att-1',
      workDate: '2026-12-04',
      scheduledMinutes: 480,
      workedMinutes: 510,
      roundedWorkMinutes: 510,
      workUnits: 1.0625,
      lateMinutes: 15,
      earlyLeaveMinutes: 0,
      latePenalty: 0,
      latePenaltyWaived: true,
      latePenaltyWaiverNote: 'Miễn phạt đi muộn do mưa lớn',
      missingPunch: false,
      missingPunchPenalty: 0,
      missingPunchPenaltyWaived: false,
      manualReward: 100000,
      overtimeMinutes: 45,
      overtimeApprovedMinutes: 30,
      period: {
        id: 'period-1',
        startDate: '2026-11-26',
        endDate: '2026-12-25',
        month: 12,
        year: 2026,
        status: 'REVIEW',
      },
      employee: {
        id: 'emp-1',
        employeeNo: 'NV001',
        fullName: 'Nguyễn Văn An',
        jobTitle: 'Chuyên viên kỹ thuật',
        department: { id: 'dept-1', code: 'TECH', name: 'Kỹ thuật' },
      },
      branch: {
        id: 'branch-hcm',
        code: 'HCM-Q1',
        name: 'Chi nhánh Quận 1',
      },
    });
    expect(result.entry.sourceSnapshot).toEqual(
      expect.objectContaining({ attendanceId: 'att-1' }),
    );
    expect(result.entry.penaltyNote).toContain('Miễn phạt đi muộn do mưa lớn');

    // Attendance assertions
    expect(result.attendance).not.toBeNull();
    expect(result.attendance).toMatchObject({
      id: 'att-1',
      status: 'LATE',
      checkInPhoto:
        'https://signed.local/download?key=attendance%2Femp-1%2Fin%2Fphoto-1.jpg',
      checkOutPhoto:
        'https://signed.local/download?key=attendance%2Femp-1%2Fout%2Fphoto-2.jpg',
      checkInLat: 10.7769,
      checkInLng: 106.7009,
      checkInDistanceMeters: 18.2,
      geofenceReason: 'INSIDE_RADIUS',
      attendanceBranchName: 'Chi nhánh Quận 1, Chi nhánh Quận 3',
      latePenaltyWaived: true,
      manualReward: 100000,
      approvalStatus: 'APPROVED',
      approvalReasons: ['LATE_ARRIVAL', 'OVERTIME'],
      approvalReviewNote: 'Đã duyệt miễn phạt và tăng ca 30 phút',
      approvalReviewedBy: {
        id: 'user-mgr',
        fullName: 'Trần Quản Lý',
        email: 'manager@demo.local',
      },
      approvalEvidencePhotos: [
        'https://signed.local/download?key=attendance%2Femp-1%2Fapproval-evidence%2Frain.jpg',
      ],
    });
    expect(result.attendance?.approvalHistory).toHaveLength(1);
    expect(result.attendance?.approvalHistory[0]).toMatchObject({
      id: 'audit-1',
      action: 'APPROVE',
      detailAction: 'APPROVE',
      actor: { id: 'user-mgr', fullName: 'Trần Quản Lý', email: 'manager@demo.local' },
    });

    // Sessions sorted chronologically (sess-1 first, sess-2 second)
    expect(result.sessions).toHaveLength(2);
    expect(result.sessions.map((s) => s.id)).toEqual(['sess-1', 'sess-2']);
    expect(result.sessions[0]).toMatchObject({
      sequence: 1,
      checkInLocation: 'Chi nhánh Quận 1',
      checkInPhoto: 'https://signed.local/download?key=attendance%2Femp-1%2Fin%2Fs1.jpg',
      checkOutPhoto: 'https://signed.local/download?key=attendance%2Femp-1%2Fout%2Fs1.jpg',
    });
    expect(result.sessions[1]).toMatchObject({
      sequence: 2,
      checkInLocation: 'Chi nhánh Quận 1',
      checkOutLocation: 'Chi nhánh Quận 3',
      attendanceBranchName: 'Chi nhánh Quận 1, Chi nhánh Quận 3',
      checkOutUpdateCount: 1,
    });

    // Correction requests with signed evidence photos & approvals
    expect(result.correctionRequests).toHaveLength(1);
    expect(result.correctionRequests[0]).toMatchObject({
      id: 'corr-1',
      reason: 'Quên bấm chấm ra khi bàn giao ca',
      status: 'APPROVED',
      evidencePhoto:
        'https://signed.local/download?key=attendance%2Femp-1%2Fcorrection%2Fev-1.jpg',
      evidencePhotos: [
        'https://signed.local/download?key=attendance%2Femp-1%2Fcorrection%2Fev-1.jpg',
        'https://signed.local/download?key=attendance%2Femp-1%2Fcorrection%2Fev-2.jpg',
      ],
      hasEvidencePhoto: true,
      reviewedById: 'user-mgr',
      reviewedBy: {
        id: 'user-mgr',
        fullName: 'Trần Quản Lý',
        email: 'manager@demo.local',
      },
      approvedBy: {
        id: 'user-mgr',
        fullName: 'Trần Quản Lý',
        email: 'manager@demo.local',
      },
      reviewedAt: '2026-12-04T11:40:00.000Z',
    });
    expect(result.correctionRequests[0].approvals).toHaveLength(2);
    expect(result.correctionRequests[0].approvals[1]).toMatchObject({
      id: 'hist-2',
      action: 'APPROVED',
      actor: { id: 'user-mgr', fullName: 'Trần Quản Lý', email: 'manager@demo.local' },
      note: 'Đã đối chiếu camera quầy lễ tân',
    });

    // Verify no sensitive fields or raw object keys leak into the response or user select
    const serialized = JSON.stringify(result);
    for (const forbidden of [
      'passwordHash',
      'refreshToken',
      'basicSalary',
      'spaBonusPercent',
      'salaryBankAccount',
      'taxCode',
      'identityCode',
      'checkInPhotoUrl',
      'checkOutPhotoUrl',
      'evidencePhotoUrl',
      'evidencePhotoUrls',
      'approvalEvidencePhotoUrls',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    const userSelectArg = prisma.user.findMany.mock.calls[0][0].select;
    expect(userSelectArg).toEqual({ id: true, fullName: true, email: true });
  });

  it('filters Vietnam timezone boundaries [17:00Z prev day, 16:59:59Z current day] accurately without UTC drift', async () => {
    const entry = makeBaseEntry({
      workDate: new Date('2026-12-04T00:00:00.000Z'),
      attendanceId: null,
    });

    const prevVnDayLastSecond = {
      id: 'corr-prev-day',
      employeeId: 'emp-1',
      attendanceId: null,
      workDate: new Date('2026-12-03T00:00:00.000Z'),
      proposedCheckIn: new Date('2026-12-03T16:59:59.000Z'), // 2026-12-03 23:59:59+07:00 (excluded)
      proposedCheckOut: null,
      reason: 'Cuối ngày 03/12 VN',
      evidencePhotoUrl: null,
      evidencePhotoUrls: [],
      status: 'PENDING',
      reviewedById: null,
      reviewedAt: null,
      reviewNote: null,
      createdAt: new Date('2026-12-03T16:59:59.000Z'),
      updatedAt: new Date('2026-12-03T16:59:59.000Z'),
      history: [],
    };

    const vnDayStartExact = {
      id: 'corr-vn-start',
      employeeId: 'emp-1',
      attendanceId: null,
      workDate: new Date('2026-12-03T17:00:00.000Z'), // 2026-12-04 00:00:00+07:00 (included!)
      proposedCheckIn: new Date('2026-12-03T17:00:00.000Z'),
      proposedCheckOut: null,
      reason: 'Đầu ngày 04/12 VN (17:00Z hôm trước)',
      evidencePhotoUrl: null,
      evidencePhotoUrls: [],
      status: 'PENDING',
      reviewedById: null,
      reviewedAt: null,
      reviewNote: null,
      createdAt: new Date('2026-12-03T17:05:00.000Z'),
      updatedAt: new Date('2026-12-03T17:05:00.000Z'),
      history: [],
    };

    const vnDayEndBeforeCutoff = {
      id: 'corr-vn-end',
      employeeId: 'emp-1',
      attendanceId: null,
      workDate: new Date('2026-12-04T00:00:00.000Z'),
      proposedCheckIn: new Date('2026-12-04T16:59:00.000Z'), // 2026-12-04 23:59:00+07:00 (included!)
      proposedCheckOut: null,
      reason: 'Cuối ngày 04/12 VN (16:59Z cùng ngày)',
      evidencePhotoUrl: null,
      evidencePhotoUrls: [],
      status: 'PENDING',
      reviewedById: null,
      reviewedAt: null,
      reviewNote: null,
      createdAt: new Date('2026-12-04T16:59:30.000Z'),
      updatedAt: new Date('2026-12-04T16:59:30.000Z'),
      history: [],
    };

    const nextVnDayStart = {
      id: 'corr-next-day',
      employeeId: 'emp-1',
      attendanceId: null,
      workDate: new Date('2026-12-05T00:00:00.000Z'),
      proposedCheckIn: new Date('2026-12-04T17:00:00.000Z'), // 2026-12-05 00:00:00+07:00 (excluded)
      proposedCheckOut: null,
      reason: 'Đầu ngày 05/12 VN',
      evidencePhotoUrl: null,
      evidencePhotoUrls: [],
      status: 'PENDING',
      reviewedById: null,
      reviewedAt: null,
      reviewNote: null,
      createdAt: new Date('2026-12-04T17:00:00.000Z'),
      updatedAt: new Date('2026-12-04T17:00:00.000Z'),
      history: [],
    };

    const { service, prisma } = makeHarness({
      entry,
      correctionRequests: [
        prevVnDayLastSecond,
        vnDayStartExact,
        vnDayEndBeforeCutoff,
        nextVnDayStart,
      ],
    });

    const result = await service.getEntryDetail('entry-1', adminUser);

    expect(result.timezone).toBe('Asia/Ho_Chi_Minh');
    expect(result.workDate).toBe('2026-12-04');

    // Verify Prisma query uses exact UTC bounds for 2026-12-04 Asia/Ho_Chi_Minh
    const correctionWhere =
      prisma.attendanceCorrectionRequest.findMany.mock.calls[0][0].where;
    expect(correctionWhere).toEqual({
      employeeId: 'emp-1',
      OR: [
        { workDate: new Date('2026-12-04T00:00:00.000Z') },
        {
          proposedCheckIn: {
            gte: new Date('2026-12-03T17:00:00.000Z'),
            lt: new Date('2026-12-04T17:00:00.000Z'),
          },
        },
        {
          AND: [
            { proposedCheckIn: null },
            {
              proposedCheckOut: {
                gte: new Date('2026-12-03T17:00:00.000Z'),
                lt: new Date('2026-12-04T17:00:00.000Z'),
              },
            },
          ],
        },
      ],
    });

    // Only events inside [2026-12-03T17:00:00Z, 2026-12-04T17:00:00Z) remain
    expect(result.correctionRequests.map((req) => req.id)).toEqual([
      'corr-vn-start',
      'corr-vn-end',
    ]);
  });

  it('handles entry with no attendance record cleanly (attendance: null, sessions: [], correctionRequests: [])', async () => {
    const entry = makeBaseEntry({
      attendanceId: null,
      workedMinutes: 0,
      roundedWorkMinutes: 0,
      workUnits: new Prisma.Decimal('0'),
      lateMinutes: 0,
      latePenalty: new Prisma.Decimal('0'),
      missingPunch: false,
      missingPunchPenalty: new Prisma.Decimal('0'),
      overtimeMinutes: 0,
      overtimeApprovedMinutes: 0,
      sourceSnapshot: { schedule: { name: 'Ca sáng' }, attendanceId: null },
    });

    const { service, prisma } = makeHarness({
      entry,
      attendanceById: null,
      attendanceByKey: null,
      correctionRequests: [],
    });

    const result = await service.getEntryDetail('entry-1', adminUser);

    expect(result.attendance).toBeNull();
    expect(result.sessions).toEqual([]);
    expect(result.correctionRequests).toEqual([]);
    expect(result.entry.attendanceId).toBeNull();
    expect(result.entry.latePenaltyWaived).toBe(false);
    expect(result.entry.latePenaltyWaiverNote).toBeNull();
    expect(prisma.branchLocation.findMany).not.toHaveBeenCalled();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(prisma.auditLog.findMany).not.toHaveBeenCalled();
  });

  it('throws 404 NotFoundException when entryId does not exist', async () => {
    const { service } = makeHarness({ entry: null });

    await expect(
      service.getEntryDetail('non-existent-id', adminUser),
    ).rejects.toThrow(NotFoundException);
  });

  it('enforces SELF and BRANCH scopes and throws 403 ForbiddenException when out of scope', async () => {
    const { service } = makeHarness();

    // NONE scope
    const noScopeUser: RequestUser = {
      id: 'user-none',
      email: 'none@demo.local',
      roles: ['employee'],
      permissions: [],
      employeeId: 'emp-1',
    };
    await expect(service.getEntryDetail('entry-1', noScopeUser)).rejects.toThrow(
      ForbiddenException,
    );

    // SELF scope for another employee -> 403
    const otherSelfUser: RequestUser = {
      id: 'user-emp-2',
      email: 'emp2@demo.local',
      roles: ['employee'],
      permissions: ['timesheet:read'],
      permissionScopes: { 'timesheet:read': 'SELF' },
      employeeId: 'emp-2',
    };
    await expect(service.getEntryDetail('entry-1', otherSelfUser)).rejects.toThrow(
      ForbiddenException,
    );

    // SELF scope for same employee -> 200
    const ownSelfUser: RequestUser = {
      ...otherSelfUser,
      id: 'user-emp-1',
      employeeId: 'emp-1',
    };
    const ownResult = await service.getEntryDetail('entry-1', ownSelfUser);
    expect(ownResult.entry.id).toBe('entry-1');

    // BRANCH scope for another branch -> 403
    const otherBranchManager: RequestUser = {
      id: 'user-bm-hn',
      email: 'bm-hn@demo.local',
      roles: ['manager'],
      permissions: ['timesheet:read'],
      permissionScopes: { 'timesheet:read': 'BRANCH' },
      branchAssignments: [
        {
          branchId: 'branch-hn',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: null,
        },
      ],
      employeeId: 'emp-bm-hn',
    };
    await expect(
      service.getEntryDetail('entry-1', otherBranchManager),
    ).rejects.toThrow(ForbiddenException);

    // BRANCH scope for matching branch -> 200
    const matchingBranchManager: RequestUser = {
      ...otherBranchManager,
      id: 'user-bm-hcm',
      branchAssignments: [
        {
          branchId: 'branch-hcm',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: null,
        },
      ],
    };
    const branchResult = await service.getEntryDetail(
      'entry-1',
      matchingBranchManager,
    );
    expect(branchResult.entry.id).toBe('entry-1');
  });
});
