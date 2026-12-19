import { type Mock, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import type { UnifiedWorkApprovalItem, WorkApprovalListResponse } from './dto/attendance.dto';
import { LeaveService } from '../leave/leave.service';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { resolveAttendanceDayFromInputs } from './effective-attendance.resolver';
import { SchedulesService } from './schedules.service';
import { WorkRosterService } from './work-roster.service';

function makeBaseMocks() {
  const sessions: Array<{
    id: string;
    attendanceId: string;
    sequence: number;
    checkInAt: Date;
    checkOutAt: Date | null;
    checkInLocationId: string | null;
    checkOutLocationId: string | null;
    checkInLat?: number | null;
    checkInLng?: number | null;
    checkOutLat?: number | null;
    checkOutLng?: number | null;
    checkInAccuracyMeters?: number | null;
    checkOutAccuracyMeters?: number | null;
    checkInDistanceMeters?: number | null;
    checkOutDistanceMeters?: number | null;
    checkInPhotoUrl?: string | null;
    checkOutPhotoUrl?: string | null;
  }> = [];

  let attendanceRow: {
    id: string;
    employeeId: string;
    workDate: Date;
    checkInAt: Date | null;
    checkOutAt: Date | null;
    checkInLocationId: string | null;
    checkOutLocationId: string | null;
    approvalStatus: 'APPROVED' | 'PENDING' | 'REJECTED';
    approvalUpdate: unknown;
    manualWorkScheduleId: string | null;
    manualWorkScheduleName: string | null;
    latePenaltyWaived: boolean;
    status: string;
  } | null = null;

  let correctionRows: Array<Record<string, unknown>> = [];
  let attendanceRows: Array<Record<string, unknown>> = [];
  let userRows: Array<{ id: string; fullName: string }> = [
    { id: 'user-emp-1', fullName: 'Nguyễn Văn A' },
    { id: 'user-mgr-b', fullName: 'Trần Quản Lý B' },
    { id: 'user-admin', fullName: 'Quản Trị Viên' },
  ];
  let auditLogRows: Array<Record<string, unknown>> = [];

  const branches = [
    {
      id: 'branch-a',
      name: 'Chi nhánh A',
      isActive: true,
      locations: [{ id: 'loc-a1', name: 'Điểm A1', branchId: 'branch-a', isActive: true }],
    },
    {
      id: 'branch-b',
      name: 'Chi nhánh B',
      isActive: true,
      locations: [{ id: 'loc-b1', name: 'Điểm B1', branchId: 'branch-b', isActive: true }],
    },
    {
      id: 'branch-c',
      name: 'Chi nhánh C',
      isActive: true,
      locations: [{ id: 'loc-c1', name: 'Điểm C1', branchId: 'branch-c', isActive: true }],
    },
  ];

  const schedules = [
    {
      id: 'sched-full',
      name: 'Ca Hành Chính',
      startTime: '08:00',
      endTime: '17:00',
      secondStartTime: null,
      secondEndTime: null,
    },
    {
      id: 'sched-split',
      name: 'Ca Gãy',
      startTime: '08:00',
      endTime: '12:00',
      secondStartTime: '13:30',
      secondEndTime: '17:30',
    },
  ];

  const employee = {
    id: 'emp-1',
    employeeNo: 'NV001',
    fullName: 'Nguyễn Văn A',
    primaryBranchId: 'branch-a',
    primaryBranch: { id: 'branch-a', name: 'Chi nhánh A' },
  };

  const findLocation = (where: Record<string, unknown>) => {
    for (const b of branches) {
      for (const loc of b.locations) {
        if (where.id && loc.id !== where.id) continue;
        if (where.branchId && loc.branchId !== where.branchId) continue;
        return loc;
      }
    }
    return null;
  };

  const prisma: Record<string, unknown> = {
    companySetting: {
      findUnique: vi.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' }),
    },
    timesheetPeriod: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    employee: {
      findFirst: vi
        .fn()
        .mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
          if (where.id === employee.id) return employee;
          return null;
        }),
      findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
        if (where.id === employee.id) return employee;
        return null;
      }),
    },
    workSchedule: {
      findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
        return schedules.find((s) => s.id === where.id) ?? null;
      }),
      findMany: vi
        .fn()
        .mockImplementation(async ({ where }: { where?: { id?: { in: string[] } } } = {}) => {
          if (where?.id?.in) return schedules.filter((s) => where.id!.in.includes(s.id));
          return schedules;
        }),
    },
    user: {
      findMany: vi
        .fn()
        .mockImplementation(async ({ where }: { where?: { id?: { in: string[] } } } = {}) => {
          if (where?.id?.in) return userRows.filter((u) => where.id!.in.includes(u.id));
          return userRows;
        }),
    },
    auditLog: {
      findMany: vi
        .fn()
        .mockImplementation(async ({ where }: { where?: { entityId?: { in: string[] } } } = {}) => {
          if (where?.entityId?.in) {
            return auditLogRows.filter((l) => where.entityId!.in.includes(String(l.entityId)));
          }
          return auditLogRows;
        }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    branch: {
      findFirst: vi
        .fn()
        .mockImplementation(async ({ where }: { where: { id: string; isActive?: boolean } }) => {
          const b = branches.find(
            (item) => item.id === where.id && (!where.isActive || item.isActive),
          );
          return b ?? null;
        }),
      findMany: vi.fn().mockResolvedValue(branches.map(({ id, name }) => ({ id, name }))),
    },
    branchLocation: {
      findFirst: vi
        .fn()
        .mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
          return findLocation(where);
        }),
      findMany: vi.fn().mockResolvedValue(
        branches.flatMap((b) =>
          b.locations.map((l) => ({
            ...l,
            latitude: 21.0,
            longitude: 105.8,
            radiusMeters: 100,
            branch: { id: b.id, name: b.name },
          })),
        ),
      ),
    },
    employeeDailySchedule: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
    attendance: {
      findFirst: vi.fn().mockImplementation(async () => attendanceRow),
      findUnique: vi
        .fn()
        .mockImplementation(async ({ where }: { where?: { id?: string } } = {}) => {
          if (where?.id) {
            const fromList = attendanceRows.find((r) => r.id === where.id);
            if (fromList) return fromList;
            if (attendanceRow && attendanceRow.id === where.id) return attendanceRow;
            return null;
          }
          return attendanceRow;
        }),
      findUniqueOrThrow: vi
        .fn()
        .mockImplementation(async ({ where }: { where?: { id?: string } } = {}) => {
          if (where?.id) {
            const fromList = attendanceRows.find((r) => r.id === where.id);
            if (fromList) return fromList;
          }
          if (!attendanceRow) throw new Error('Attendance not found');
          return attendanceRow;
        }),
      findMany: vi.fn().mockImplementation(async () => attendanceRows),
      upsert: vi
        .fn()
        .mockImplementation(
          async ({
            create,
            update,
          }: {
            create: Record<string, unknown>;
            update: Record<string, unknown>;
          }) => {
            if (!attendanceRow) {
              attendanceRow = {
                id: 'att-1',
                employeeId: String(create.employeeId),
                workDate: create.workDate as Date,
                checkInAt: (create.checkInAt as Date | null) ?? null,
                checkOutAt: (create.checkOutAt as Date | null) ?? null,
                checkInLocationId: null,
                checkOutLocationId: null,
                approvalStatus: (create.approvalStatus as 'APPROVED') ?? 'APPROVED',
                approvalUpdate: null,
                manualWorkScheduleId: null,
                manualWorkScheduleName: null,
                latePenaltyWaived: false,
                status: (create.status as string) ?? 'ABSENT',
              };
            } else {
              attendanceRow = { ...attendanceRow, ...update };
            }
            return attendanceRow;
          },
        ),
      update: vi
        .fn()
        .mockImplementation(
          async ({ where, data }: { where?: { id?: string }; data: Record<string, unknown> }) => {
            if (where?.id) {
              const idx = attendanceRows.findIndex((r) => r.id === where.id);
              if (idx >= 0) {
                attendanceRows[idx] = { ...attendanceRows[idx], ...data };
                return attendanceRows[idx];
              }
            }
            attendanceRow = { ...attendanceRow!, ...data };
            return attendanceRow;
          },
        ),
      delete: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
        const idx = attendanceRows.findIndex((r) => r.id === where.id);
        if (idx >= 0) return attendanceRows.splice(idx, 1)[0];
        return attendanceRow;
      }),
    },
    attendanceSession: {
      findFirst: vi
        .fn()
        .mockImplementation(async ({ where }: { where?: { attendanceId?: string } } = {}) => {
          return (
            sessions.find((s) => !where?.attendanceId || s.attendanceId === where.attendanceId) ??
            null
          );
        }),
      findUnique: vi
        .fn()
        .mockImplementation(
          async ({
            where,
          }: {
            where: { attendanceId_sequence: { attendanceId: string; sequence: number } };
          }) => {
            return (
              sessions.find(
                (s) =>
                  s.attendanceId === where.attendanceId_sequence.attendanceId &&
                  s.sequence === where.attendanceId_sequence.sequence,
              ) ?? null
            );
          },
        ),
      findMany: vi
        .fn()
        .mockImplementation(async ({ where }: { where: { attendanceId: string } }) => {
          return sessions
            .filter((s) => s.attendanceId === where.attendanceId)
            .sort((a, b) => a.sequence - b.sequence);
        }),
      create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `sess-${sessions.length + 1}`,
          attendanceId: String(data.attendanceId),
          sequence: Number(data.sequence),
          checkInAt: data.checkInAt as Date,
          checkOutAt: (data.checkOutAt as Date | null) ?? null,
          checkInLocationId: (data.checkInLocationId as string | null) ?? null,
          checkOutLocationId: (data.checkOutLocationId as string | null) ?? null,
        };
        sessions.push(created);
        return created;
      }),
      update: vi
        .fn()
        .mockImplementation(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const idx = sessions.findIndex((s) => s.id === where.id);
            sessions[idx] = { ...sessions[idx], ...data };
            return sessions[idx];
          },
        ),
    },
    attendanceCorrectionRequest: {
      findFirst: vi
        .fn()
        .mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
          return (
            correctionRows.find((r) => {
              if (where.id && r.id !== where.id) return false;
              if (where.employeeId && r.employeeId !== where.employeeId) return false;
              if (where.requestType && r.requestType !== where.requestType) return false;
              if (
                where.workDate instanceof Date &&
                (r.workDate as Date).toISOString().slice(0, 10) !==
                  where.workDate.toISOString().slice(0, 10)
              )
                return false;
              if (
                where.status &&
                typeof where.status === 'object' &&
                'in' in (where.status as Record<string, unknown>)
              ) {
                const allowed = (where.status as { in: string[] }).in;
                if (!allowed.includes(String(r.status))) return false;
              }
              return true;
            }) ?? null
          );
        }),
      findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
        return correctionRows.find((r) => r.id === where.id) ?? null;
      }),
      findUniqueOrThrow: vi
        .fn()
        .mockImplementation(async ({ where }: { where: { id: string } }) => {
          const found = correctionRows.find((r) => r.id === where.id);
          if (!found) throw new Error('Not found');
          return found;
        }),
      findMany: vi.fn().mockImplementation(async () => correctionRows),
      create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `corr-${correctionRows.length + 1}`,
          status: 'PENDING',
          reviewedById: null,
          reviewedAt: null,
          reviewNote: null,
          overtimeApprovedMinutes: null,
          createdAt: new Date('2026-12-05T02:00:00.000Z'),
          updatedAt: new Date('2026-12-05T02:00:00.000Z'),
          employee,
          workSchedule: schedules.find((s) => s.id === data.workScheduleId) ?? null,
          branch: branches.find((b) => b.id === data.branchId)
            ? { id: data.branchId, name: branches.find((b) => b.id === data.branchId)!.name }
            : null,
          branchLocation: data.branchLocationId
            ? findLocation({ id: data.branchLocationId })
            : null,
          secondBranch: branches.find((b) => b.id === data.secondBranchId)
            ? {
                id: data.secondBranchId,
                name: branches.find((b) => b.id === data.secondBranchId)!.name,
              }
            : null,
          secondBranchLocation: data.secondBranchLocationId
            ? findLocation({ id: data.secondBranchLocationId })
            : null,
          reviewedBy: null,
          history: [],
          ...data,
        };
        correctionRows.push(row);
        return row;
      }),
      update: vi
        .fn()
        .mockImplementation(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const idx = correctionRows.findIndex((r) => r.id === where.id);
            correctionRows[idx] = { ...correctionRows[idx], ...data, updatedAt: new Date() };
            return correctionRows[idx];
          },
        ),
      delete: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
        const idx = correctionRows.findIndex((r) => r.id === where.id);
        const [removed] = correctionRows.splice(idx, 1);
        return removed;
      }),
    },
    attendanceCorrectionHistory: {
      create: vi.fn().mockResolvedValue({ id: 'hist-1' }),
    },
    leaveRequest: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
  prisma.$transaction = vi.fn(async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma));

  const storage = {
    putBase64Image: vi.fn(
      async (prefix: string) => `${prefix}/img-${Math.random().toString(36).slice(2, 8)}.jpg`,
    ),
    presignedDownload: vi.fn(async (key: string) => `https://cdn.local/signed/${key}`),
    remove: vi.fn().mockResolvedValue(undefined),
  };

  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const scheduleResolver = {
    resolve: vi.fn().mockResolvedValue({
      workSchedule: schedules[0],
      source: 'ASSIGNMENT',
    }),
  };
  const workRoster = {
    upsertDay: vi.fn().mockResolvedValue({ id: 'daily-1' }),
  };
  const notifications = {
    notifyPermission: vi.fn().mockResolvedValue(undefined),
    notifyEmployee: vi.fn().mockResolvedValue(undefined),
  };
  const payslipSync = {
    assertPayrollMonthEditableForEmployees: vi.fn().mockResolvedValue(undefined),
    ensureDraft: vi.fn().mockResolvedValue(undefined),
    markNeedsRecalc: vi.fn().mockResolvedValue(undefined),
  };

  const service = new AttendanceService(
    prisma as unknown as ConstructorParameters<typeof AttendanceService>[0],
    storage as unknown as ConstructorParameters<typeof AttendanceService>[1],
    audit as unknown as ConstructorParameters<typeof AttendanceService>[2],
    {} as ConstructorParameters<typeof AttendanceService>[3],
    scheduleResolver as unknown as ConstructorParameters<typeof AttendanceService>[4],
    workRoster as unknown as ConstructorParameters<typeof AttendanceService>[5],
    notifications as unknown as ConstructorParameters<typeof AttendanceService>[6],
    payslipSync as unknown as ConstructorParameters<typeof AttendanceService>[7],
  );

  return {
    service,
    prisma,
    storage,
    audit,
    scheduleResolver,
    workRoster,
    notifications,
    payslipSync,
    sessions,
    getAttendance: () => attendanceRow,
    setAttendance: (val: typeof attendanceRow) => {
      attendanceRow = val;
    },
    getCorrections: () => correctionRows,
    setCorrections: (val: Array<Record<string, unknown>>) => {
      correctionRows = val;
    },
    getAttendanceRows: () => attendanceRows,
    setAttendanceRows: (val: Array<Record<string, unknown>>) => {
      attendanceRows = val;
    },
    setUsers: (val: Array<{ id: string; fullName: string }>) => {
      userRows = val;
    },
    setAuditLogs: (val: Array<Record<string, unknown>>) => {
      auditLogRows = val;
    },
  };
}

describe('Work Approval Requests (Unified AttendanceCorrectionRequest + Leave)', () => {
  describe('5 requestTypes + cross-branch + split shift + multi-photo', () => {
    it('creates and approves a split-shift MISSED_PUNCH working at another branch (đi làm hộ) with 2 branches and 3 evidence photos', async () => {
      const m = makeBaseMocks();
      const created = await m.service.createCorrectionRequest(
        'emp-1',
        {
          requestType: 'MISSED_PUNCH',
          workDate: '2026-12-04',
          workScheduleId: 'sched-split',
          branchId: 'branch-b', // Cross-branch! Employee primaryBranchId is branch-a
          secondBranchId: 'branch-c',
          proposedCheckIn: '2026-12-04T01:00:00.000Z', // 08:00 ICT
          proposedCheckOut: '2026-12-04T05:00:00.000Z', // 12:00 ICT
          proposedCheckIn2: '2026-12-04T06:30:00.000Z', // 13:30 ICT
          proposedCheckOut2: '2026-12-04T10:30:00.000Z', // 17:30 ICT
          reason: 'Đi làm hộ chi nhánh B ca sáng và chi nhánh C ca chiều',
          evidencePhotos: [
            'data:image/jpeg;base64,img1',
            'data:image/jpeg;base64,img2',
            'data:image/jpeg;base64,img3',
          ],
        },
        { actorId: 'user-emp-1' },
      );

      expect(created.requestType).toBe('MISSED_PUNCH');
      expect(created.branchId).toBe('branch-b');
      expect(created.branchLocationId).toBe('loc-b1');
      expect(created.secondBranchId).toBe('branch-c');
      expect(created.secondBranchLocationId).toBe('loc-c1');
      expect(created.evidencePhotos).toHaveLength(3);
      expect(created.evidencePhoto).toBe(created.evidencePhotos[0]);
      expect(created.evidencePhotos[0]).toContain('https://cdn.local/signed/');
      expect(m.notifications.notifyPermission).toHaveBeenCalledWith(
        'attendance:review',
        expect.objectContaining({ type: 'ATTENDANCE_CORRECTION_SUBMITTED' }),
        'user-emp-1',
      );

      // Manager of branch-b (target cross-branch, NOT employee's primary branch-a!) approves
      const approved = await m.service.reviewCorrectionRequest(
        created.id,
        { decision: 'APPROVED', note: 'Xác nhận đi làm hộ đủ 2 ca' },
        { actorId: 'user-mgr-b' },
        ['branch-b'],
      );

      expect(approved.status).toBe('APPROVED');
      expect(approved.evidencePhotos).toHaveLength(3);
      // Item 946 Hard Invariant 1: Never overwrite Attendance, AttendanceSession, or EmployeeDailySchedule
      expect(m.sessions).toHaveLength(0);
      expect(m.workRoster.upsertDay).not.toHaveBeenCalled();
      expect(m.payslipSync.ensureDraft).toHaveBeenCalledTimes(1);
      expect(m.payslipSync.markNeedsRecalc).toHaveBeenCalledTimes(1);
      const resolvedSplit = resolveAttendanceDayFromInputs({
        employeeId: 'emp-1',
        workDate: '2026-12-04',
        timezone: 'Asia/Ho_Chi_Minh',
        correctionRequests: [approved as never],
      });
      expect(resolvedSplit.effective.sessions).toHaveLength(2);
      expect(resolvedSplit.effective.sessions[0]).toMatchObject({
        sequence: 1,
        checkInLocationId: 'loc-b1',
        checkOutLocationId: 'loc-b1',
      });
      expect(resolvedSplit.effective.sessions[1]).toMatchObject({
        sequence: 2,
        checkInLocationId: 'loc-c1',
        checkOutLocationId: 'loc-c1',
      });
      expect(resolvedSplit.effective.schedule?.id).toBe('sched-split');
    });

    it('rejects more than 5 evidence photos and rejects proposedCheckOut2 without proposedCheckIn2', async () => {
      const m = makeBaseMocks();

      await expect(
        m.service.createCorrectionRequest(
          'emp-1',
          {
            requestType: 'MISSED_PUNCH',
            workDate: '2026-12-04',
            proposedCheckIn: '2026-12-04T01:00:00.000Z',
            reason: 'Gửi quá 5 ảnh minh chứng',
            evidencePhotos: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
          },
          { actorId: 'user-emp-1' },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        m.service.createCorrectionRequest(
          'emp-1',
          {
            requestType: 'MISSED_PUNCH',
            workDate: '2026-12-04',
            proposedCheckIn: '2026-12-04T01:00:00.000Z',
            proposedCheckOut2: '2026-12-04T10:30:00.000Z',
            reason: 'Chỉ gửi giờ ra ca 2 mà thiếu giờ vào ca 2',
          },
          { actorId: 'user-emp-1' },
        ),
      ).rejects.toThrow('Cần bổ sung giờ vào ca 2 trước khi thêm giờ ra ca 2');
    });

    it('creates and approves LATE_ARRIVAL (via lateArrivalTime alias) on a future date without fabricating a punch session, and waives late penalty', async () => {
      const m = makeBaseMocks();
      const created = await m.service.createCorrectionRequest(
        'emp-1',
        {
          requestType: 'LATE_ARRIVAL',
          workDate: '2026-12-10',
          lateArrivalTime: '2026-12-10T02:00:00.000Z', // 09:00 ICT
          reason: 'Xin đi muộn 1 tiếng do khám sức khỏe',
          evidencePhotos: ['data:image/jpeg;base64,img1'],
        },
        { actorId: 'user-emp-1' },
      );
      expect(created.requestType).toBe('LATE_ARRIVAL');
      expect(created.proposedCheckIn).toEqual(new Date('2026-12-10T02:00:00.000Z'));

      const approvedLate = await m.service.reviewCorrectionRequest(
        created.id,
        { decision: 'APPROVED', note: 'Đồng ý đi muộn' },
        { actorId: 'user-admin' },
      );

      expect(m.sessions).toHaveLength(0);
      expect(approvedLate.status).toBe('APPROVED');
      const resolvedLate = resolveAttendanceDayFromInputs({
        employeeId: 'emp-1',
        workDate: '2026-12-10',
        timezone: 'Asia/Ho_Chi_Minh',
        correctionRequests: [approvedLate as never],
      });
      expect(resolvedLate.effective.sessions).toHaveLength(0);
      expect(resolvedLate.effective.latePenaltyWaived).toBe(true);
    });

    it('creates and approves EARLY_LEAVE and OVERTIME (writing overtimeApprovedMinutes into approvalUpdate.items for payroll)', async () => {
      const m = makeBaseMocks();

      // Same day: both EARLY_LEAVE and OVERTIME are distinct requestTypes so both can coexist
      const early = await m.service.createCorrectionRequest(
        'emp-1',
        {
          requestType: 'EARLY_LEAVE',
          workDate: '2026-12-06',
          proposedCheckOut: '2026-12-06T09:00:00.000Z',
          reason: 'Xin về sớm 1 tiếng đón con',
          evidencePhotos: ['data:image/jpeg;base64,img1'],
        },
        { actorId: 'user-emp-1' },
      );
      const ot = await m.service.createCorrectionRequest(
        'emp-1',
        {
          requestType: 'OVERTIME',
          workDate: '2026-12-06',
          overtimeMinutes: 90,
          reason: 'Xin tăng ca 90 phút kiểm kê kho',
          evidencePhotos: ['data:image/jpeg;base64,img2'],
        },
        { actorId: 'user-emp-1' },
      );

      const earlyReviewed = await m.service.reviewCorrectionRequest(
        early.id,
        { decision: 'APPROVED' },
        { actorId: 'user-admin' },
      );
      const otReviewed = await m.service.reviewCorrectionRequest(
        ot.id,
        { decision: 'APPROVED', overtimeApprovedMinutes: 60, note: 'Duyệt 60 phút' },
        { actorId: 'user-admin' },
      );

      expect(otReviewed.overtimeApprovedMinutes).toBe(60);
      const resolvedCombined = resolveAttendanceDayFromInputs({
        employeeId: 'emp-1',
        workDate: '2026-12-06',
        timezone: 'Asia/Ho_Chi_Minh',
        correctionRequests: [earlyReviewed as never, otReviewed as never],
      });
      expect(resolvedCombined.effective.earlyLeavePenaltyWaived).toBe(true);
      expect(resolvedCombined.effective.overtimeApprovedMinutes).toBe(60);
    });

    it('creates and approves SCHEDULE_CHANGE (cross-branch work without punch times) updating roster and schedule', async () => {
      const m = makeBaseMocks();
      const created = await m.service.createCorrectionRequest(
        'emp-1',
        {
          requestType: 'SCHEDULE_CHANGE',
          workDate: '2026-12-08',
          workScheduleId: 'sched-full',
          branchId: 'branch-b',
          reason: 'Xin chuyển sang làm hộ chi nhánh B ngày 08/12',
          evidencePhotos: ['data:image/jpeg;base64,img1'],
        },
        { actorId: 'user-emp-1' },
      );

      const approvedSched = await m.service.reviewCorrectionRequest(
        created.id,
        { decision: 'APPROVED' },
        { actorId: 'user-admin' },
      );

      // Item 946 Hard Invariant 1: Never mutate EmployeeDailySchedule directly
      expect(m.workRoster.upsertDay).not.toHaveBeenCalled();
      const resolvedSched = resolveAttendanceDayFromInputs({
        employeeId: 'emp-1',
        workDate: '2026-12-08',
        timezone: 'Asia/Ho_Chi_Minh',
        correctionRequests: [approvedSched as never],
      });
      expect(resolvedSched.effective.schedule?.id).toBe('sched-full');
      expect(resolvedSched.effective.branchId).toBe('branch-b');
    });

    it('presigns evidence photos in pendingCorrectionRequests', async () => {
      const m = makeBaseMocks();
      m.setCorrections([
        {
          id: 'corr-legacy',
          employeeId: 'emp-1',
          attendanceId: null,
          requestType: 'MISSED_PUNCH',
          workDate: new Date('2026-12-04T00:00:00.000Z'),
          proposedCheckIn: new Date('2026-12-04T01:00:00.000Z'),
          proposedCheckOut: null,
          reason: 'Legacy single photo row',
          evidencePhotoUrl: 'attendance/emp-1/old.jpg',
          evidencePhotoUrls: [],
          status: 'PENDING',
          reviewedById: null,
          reviewedAt: null,
          reviewNote: null,
          createdAt: new Date('2026-12-05T00:00:00.000Z'),
          updatedAt: new Date('2026-12-05T00:00:00.000Z'),
        },
      ]);

      const pending = await m.service.pendingCorrectionRequests();
      expect(pending).toHaveLength(1);
      expect(pending[0].evidencePhoto).toBe('https://cdn.local/signed/attendance/emp-1/old.jpg');
      expect(pending[0].evidencePhotos).toEqual([
        'https://cdn.local/signed/attendance/emp-1/old.jpg',
      ]);
      expect(pending[0].hasEvidencePhoto).toBe(true);
    });
  });

  describe('DELETE /attendance/correction-requests/:id (withdraw / delete)', () => {
    it('allows owner to withdraw PENDING/NEEDS_MORE_INFO, blocks APPROVED/REJECTED with 409, and blocks non-owner with 403', async () => {
      const m = makeBaseMocks();
      const created = await m.service.createCorrectionRequest(
        'emp-1',
        {
          requestType: 'MISSED_PUNCH',
          workDate: '2026-12-04',
          proposedCheckIn: '2026-12-04T01:00:00.000Z',
          proposedCheckOut: '2026-12-04T10:00:00.000Z',
          reason: 'Quên chấm vào buổi sáng',
          evidencePhotos: ['data:image/jpeg;base64,photo1'],
        },
        { actorId: 'user-emp-1' },
      );

      // Another employee cannot withdraw -> 403
      await expect(
        m.service.deleteCorrectionRequest(
          created.id,
          { employeeId: 'emp-other', canDeleteAny: false },
          { actorId: 'user-other' },
        ),
      ).rejects.toThrow(ForbiddenException);

      // Owner withdraws PENDING -> succeeds, cleans up storage & records audit
      const res = await m.service.deleteCorrectionRequest(
        created.id,
        { employeeId: 'emp-1', canDeleteAny: false },
        { actorId: 'user-emp-1' },
      );
      expect(res).toEqual({ success: true, id: created.id });
      expect(m.storage.remove).toHaveBeenCalledTimes(1);
      expect(m.audit.record).toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: 'DELETE',
          entity: 'AttendanceCorrectionRequest',
          entityId: created.id,
        }),
      );

      // Approved request cannot be deleted -> 409 ConflictException
      m.setCorrections([
        {
          id: 'corr-approved',
          employeeId: 'emp-1',
          workDate: new Date('2026-12-04T00:00:00.000Z'),
          status: 'APPROVED',
          evidencePhotoUrl: null,
          evidencePhotoUrls: [],
        },
      ]);
      await expect(
        m.service.deleteCorrectionRequest(
          'corr-approved',
          { employeeId: 'emp-1', canDeleteAny: true },
          { actorId: 'user-admin' },
        ),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('manualAttendanceSuggestions(employeeId, workDate)', () => {
    it('returns daily roster schedule and both branchIds for a split shift on a specified workDate', async () => {
      const m = makeBaseMocks();
      (m.prisma.employeeDailySchedule as { findUnique: Mock }).findUnique.mockResolvedValueOnce({
        workSchedule: {
          id: 'sched-split',
          name: 'Ca Gãy',
          startTime: '08:00',
          endTime: '12:00',
          secondStartTime: '13:30',
          secondEndTime: '17:30',
        },
        segments: [
          { sequence: 1, branchId: 'branch-b', branch: { id: 'branch-b', name: 'Chi nhánh B' } },
          { sequence: 2, branchId: 'branch-c', branch: { id: 'branch-c', name: 'Chi nhánh C' } },
        ],
      });

      const suggestion = await m.service.manualAttendanceSuggestions('emp-1', '2026-12-12');
      expect(suggestion).toEqual({
        workDate: '2026-12-12',
        workScheduleId: 'sched-split',
        workScheduleName: 'Ca Gãy',
        startTime: '08:00',
        endTime: '12:00',
        secondStartTime: '13:30',
        secondEndTime: '17:30',
        isSplitShift: true,
        branchId: 'branch-b',
        branchName: 'Chi nhánh B',
        branchLocationId: 'loc-b1',
        secondBranchId: 'branch-c',
        secondBranchName: 'Chi nhánh C',
        secondBranchLocationId: 'loc-c1',
      });
    });

    it('falls back to employee primaryBranch and resolved schedule when no roster row exists, and rejects invalid workDate', async () => {
      const m = makeBaseMocks();
      const suggestion = await m.service.manualAttendanceSuggestions('emp-1', '2026-11-28');
      expect(suggestion).toMatchObject({
        workDate: '2026-11-28',
        workScheduleId: 'sched-full',
        isSplitShift: false,
        branchId: 'branch-a',
        branchName: 'Chi nhánh A',
        branchLocationId: 'loc-a1',
        secondBranchId: null,
        secondBranchLocationId: null,
      });

      await expect(m.service.manualAttendanceSuggestions('emp-1', 'not-a-date')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('Unified feed & Controller RBAC (SELF / BRANCH / ALL)', () => {
    it('merges AttendanceCorrectionRequest and LeaveRequest sorted newest-first in listWorkApprovalRequests', async () => {
      const m = makeBaseMocks();
      m.setCorrections([
        {
          id: 'corr-1',
          employeeId: 'emp-1',
          attendanceId: 'att-1',
          requestType: 'SCHEDULE_CHANGE',
          workDate: new Date('2026-12-06T00:00:00.000Z'),
          workScheduleId: 'sched-full',
          workSchedule: {
            id: 'sched-full',
            name: 'Ca Hành Chính',
            startTime: '08:00',
            endTime: '17:00',
            secondStartTime: null,
            secondEndTime: null,
          },
          branchId: 'branch-b',
          branch: { id: 'branch-b', name: 'Chi nhánh B' },
          branchLocationId: 'loc-b1',
          branchLocation: { id: 'loc-b1', name: 'Điểm B1', branchId: 'branch-b' },
          secondBranchId: null,
          secondBranch: null,
          secondBranchLocationId: null,
          secondBranchLocation: null,
          proposedCheckIn: null,
          proposedCheckOut: null,
          proposedCheckIn2: null,
          proposedCheckOut2: null,
          overtimeMinutes: null,
          overtimeApprovedMinutes: null,
          reason: 'Đi làm hộ chi nhánh B',
          evidencePhotoUrl: 'attendance/emp-1/c1.jpg',
          evidencePhotoUrls: ['attendance/emp-1/c1.jpg'],
          status: 'PENDING',
          reviewedById: null,
          reviewedBy: null,
          reviewedAt: null,
          reviewNote: null,
          employee: {
            id: 'emp-1',
            employeeNo: 'NV001',
            fullName: 'Nguyễn Văn A',
            primaryBranchId: 'branch-a',
          },
          history: [],
          createdAt: new Date('2026-12-05T03:00:00.000Z'),
          updatedAt: new Date('2026-12-05T03:00:00.000Z'),
        },
      ]);
      (m.prisma.leaveRequest as { findMany: Mock }).findMany.mockResolvedValueOnce([
        {
          id: 'leave-1',
          employeeId: 'emp-1',
          leaveTypeId: 'lt-annual',
          startDate: new Date('2026-12-10T00:00:00.000Z'),
          endDate: new Date('2026-12-12T00:00:00.000Z'),
          reason: 'Nghỉ phép năm 3 ngày',
          documentUrl: null,
          evidencePhotoUrls: ['leave/emp-1/l1.jpg'],
          status: 'APPROVED',
          createdAt: new Date('2026-12-05T05:00:00.000Z'),
          updatedAt: new Date('2026-12-05T05:30:00.000Z'),
          employee: {
            id: 'emp-1',
            fullName: 'Nguyễn Văn A',
            employeeNo: 'NV001',
            primaryBranchId: 'branch-a',
            primaryBranch: { id: 'branch-a', name: 'Chi nhánh A' },
          },
          leaveType: { id: 'lt-annual', name: 'Nghỉ phép năm', requiresDoc: false },
          events: [
            {
              id: 'ev-1',
              action: 'APPROVED',
              comment: 'Duyệt nghỉ phép',
              actorUserId: 'user-admin',
              actor: { id: 'user-admin', fullName: 'Admin' },
              createdAt: new Date('2026-12-05T05:30:00.000Z'),
            },
          ],
        },
      ]);

      const feed = await m.service.listWorkApprovalRequests({}, { includeLeave: true });

      expect(feed).toHaveLength(2);
      expect(feed[0]).toMatchObject({
        id: 'leave-1',
        source: 'LEAVE',
        requestType: 'LEAVE',
        status: 'APPROVED',
        startDate: '2026-12-10',
        endDate: '2026-12-12',
        totalDays: 3,
        branchId: 'branch-a',
        reviewNote: 'Duyệt nghỉ phép',
        evidencePhoto: 'https://cdn.local/signed/leave/emp-1/l1.jpg',
      });
      expect(feed[1]).toMatchObject({
        id: 'corr-1',
        source: 'CORRECTION',
        requestType: 'SCHEDULE_CHANGE',
        status: 'PENDING',
        workDate: '2026-12-06',
        totalDays: 1,
        branchId: 'branch-b',
        evidencePhoto: 'https://cdn.local/signed/attendance/emp-1/c1.jpg',
      });
    });

    it('enforces SELF/BRANCH/ALL scope on manualAttendanceSuggestions and unified create/review delegation in AttendanceController', async () => {
      const m = makeBaseMocks();
      const leaveService = {
        create: vi.fn().mockResolvedValue({
          id: 'leave-new',
          employeeId: 'emp-1',
          leaveTypeId: 'lt-annual',
          startDate: new Date('2026-12-15T00:00:00.000Z'),
          endDate: new Date('2026-12-16T00:00:00.000Z'),
          reason: 'Nghỉ phép cuối năm',
          documentUrl: null,
          evidencePhotos: [],
          status: 'PENDING',
          createdAt: new Date('2026-12-05T04:00:00.000Z'),
          updatedAt: new Date('2026-12-05T04:00:00.000Z'),
          employee: {
            id: 'emp-1',
            fullName: 'Nguyễn Văn A',
            employeeNo: 'NV001',
            primaryBranchId: 'branch-a',
            primaryBranch: { id: 'branch-a', name: 'Chi nhánh A' },
          },
          leaveType: { id: 'lt-annual', name: 'Nghỉ phép năm', requiresDoc: false },
          events: [],
        }),
        getById: vi.fn().mockResolvedValue({
          id: 'leave-new',
          startDate: new Date('2026-12-15T00:00:00.000Z'),
          endDate: new Date('2026-12-16T00:00:00.000Z'),
        }),
        decide: vi.fn().mockResolvedValue({
          id: 'leave-new',
          employeeId: 'emp-1',
          leaveTypeId: 'lt-annual',
          startDate: new Date('2026-12-15T00:00:00.000Z'),
          endDate: new Date('2026-12-16T00:00:00.000Z'),
          reason: 'Nghỉ phép cuối năm',
          documentUrl: null,
          evidencePhotos: [],
          status: 'APPROVED',
          createdAt: new Date('2026-12-05T04:00:00.000Z'),
          updatedAt: new Date('2026-12-05T04:10:00.000Z'),
          employee: {
            id: 'emp-1',
            fullName: 'Nguyễn Văn A',
            employeeNo: 'NV001',
            primaryBranchId: 'branch-a',
            primaryBranch: { id: 'branch-a', name: 'Chi nhánh A' },
          },
          leaveType: { id: 'lt-annual', name: 'Nghỉ phép năm', requiresDoc: false },
          events: [],
        }),
      };

      const controller = new AttendanceController(
        m.service,
        {} as unknown as SchedulesService,
        {} as unknown as WorkRosterService,
        leaveService as unknown as LeaveService,
      );

      const selfUser: RequestUser = {
        id: 'user-emp-1',
        email: 'emp1@nexus.local',
        roles: ['employee'],
        permissions: ['attendance:read', 'attendance:create', 'leave:read', 'leave:create'],
        permissionScopes: {
          'attendance:read': 'SELF',
          'attendance:create': 'SELF',
          'leave:read': 'SELF',
          'leave:create': 'SELF',
        },
        employeeId: 'emp-1',
      };

      const adminUser: RequestUser = {
        id: 'user-admin',
        email: 'admin@nexus.local',
        roles: ['admin'],
        permissions: ['attendance:read', 'attendance:review', 'leave:read', 'leave:approve'],
        permissionScopes: {
          'attendance:read': 'ALL',
          'attendance:review': 'ALL',
          'leave:read': 'ALL',
          'leave:approve': 'ALL',
        },
        isSuperAdmin: true,
      };

      // SELF user asking suggestions for self -> allowed
      const ownSuggestion = await controller.manualAttendanceSuggestions(
        'emp-1',
        '2026-12-05',
        selfUser,
      );
      expect(ownSuggestion.branchId).toBe('branch-a');

      // SELF user asking suggestions for another employee -> 403
      await expect(
        controller.manualAttendanceSuggestions('emp-2', '2026-12-05', selfUser),
      ).rejects.toThrow(ForbiddenException);

      // Unified POST for LEAVE delegates to LeaveService
      const leaveCreated = await controller.createWorkApprovalRequest(
        {
          requestType: 'LEAVE',
          leaveTypeId: 'lt-annual',
          startDate: '2026-12-15',
          endDate: '2026-12-16',
          reason: 'Nghỉ phép cuối năm',
        },
        selfUser,
      );
      expect(leaveCreated.source).toBe('LEAVE');
      expect(leaveCreated.totalDays).toBe(2);
      expect(leaveService.create).toHaveBeenCalledTimes(1);

      // SELF user trying to review LEAVE -> 403
      await expect(
        controller.reviewWorkApprovalRequest(
          'leave',
          'leave-new',
          { decision: 'APPROVED' },
          selfUser,
        ),
      ).rejects.toThrow(ForbiddenException);

      // Admin reviewing LEAVE via unified review -> delegates to LeaveService.decide
      const leaveReviewed = await controller.reviewWorkApprovalRequest(
        'leave',
        'leave-new',
        { decision: 'APPROVED', note: 'OK' },
        adminUser,
      );
      expect(leaveReviewed.status).toBe('APPROVED');
      expect(leaveService.decide).toHaveBeenCalledWith(
        'leave-new',
        { decision: 'APPROVED', comment: 'OK' },
        'user-admin',
        { actorId: 'user-admin' },
      );
    });

    it('updates correction request with schedule, cross-branch, split-shift times, and photo removal/addition while enforcing <=5 limit', async () => {
      const m = makeBaseMocks();
      const created = await m.service.createCorrectionRequest(
        'emp-1',
        {
          requestType: 'MISSED_PUNCH',
          workDate: '2026-12-04',
          proposedCheckIn: '2026-12-04T01:00:00.000Z',
          proposedCheckOut: '2026-12-04T05:00:00.000Z',
          reason: 'Ban đầu chỉ gửi giờ vào ca 1',
          evidencePhotos: [
            'data:image/jpeg;base64,cDE=',
            'data:image/jpeg;base64,cDI=',
            'data:image/jpeg;base64,cDM=',
          ],
        },
        { actorId: 'user-emp-1' },
      );

      // Adding 3 more to existing 3 -> 6 > 5 -> 400
      await expect(
        m.service.updateCorrectionRequest(
          created.id,
          'emp-1',
          {
            reason: 'Thêm quá 5 ảnh minh chứng',
            evidencePhotos: [
              'data:image/jpeg;base64,cDQ=',
              'data:image/jpeg;base64,cDU=',
              'data:image/jpeg;base64,cDY=',
            ],
          },
          { actorId: 'user-emp-1' },
        ),
      ).rejects.toThrow(BadRequestException);

      // Remove 1 photo (index 0) and add 2 photos (total 4), switch to cross-branch + ca 2
      const updated = await m.service.updateCorrectionRequest(
        created.id,
        'emp-1',
        {
          workScheduleId: 'sched-split',
          branchId: 'branch-b',
          secondBranchId: 'branch-c',
          proposedCheckOut: '2026-12-04T05:00:00.000Z',
          proposedCheckIn2: '2026-12-04T06:30:00.000Z',
          proposedCheckOut2: '2026-12-04T10:30:00.000Z',
          reason: 'Bổ sung ca 2 đi làm hộ chi nhánh C',
          removeEvidencePhotoIndexes: [0],
          evidencePhotos: ['data:image/jpeg;base64,cDQ=', 'data:image/jpeg;base64,cDU='],
        },
        { actorId: 'user-emp-1' },
      );

      expect(updated.branchId).toBe('branch-b');
      expect(updated.secondBranchId).toBe('branch-c');
      expect(updated.evidencePhotos).toHaveLength(4);
      expect(m.storage.remove).toHaveBeenCalledTimes(1);
    });

    it('passes full filter & BRANCH cross-branch scope clauses in listCorrectionRequests and blocks locked periods/payslips with 409', async () => {
      const m = makeBaseMocks();
      const findManyMock = (m.prisma.attendanceCorrectionRequest as { findMany: Mock }).findMany;

      await m.service.listCorrectionRequests(
        {
          status: 'APPROVED',
          requestType: 'SCHEDULE_CHANGE',
          branchId: 'branch-b',
          from: '2026-12-01',
          to: '2026-12-31',
          search: 'làm hộ',
        },
        null,
        ['branch-b'],
      );

      const whereArg = findManyMock.mock.calls[0][0].where as {
        AND: Array<Record<string, unknown>>;
      };
      expect(whereArg.AND).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            OR: expect.arrayContaining([
              { branchId: { in: ['branch-b'] } },
              { secondBranchId: { in: ['branch-b'] } },
            ]),
          }),
          { status: 'APPROVED' },
          { requestType: 'SCHEDULE_CHANGE' },
        ]),
      );

      // Locked timesheet period -> 409
      (m.prisma.timesheetPeriod as { findMany: Mock }).findMany.mockResolvedValueOnce([
        {
          startDate: new Date('2026-12-01T00:00:00.000Z'),
          endDate: new Date('2026-12-31T00:00:00.000Z'),
        },
      ]);
      await expect(
        m.service.createCorrectionRequest(
          'emp-1',
          {
            requestType: 'MISSED_PUNCH',
            workDate: '2026-12-04',
            proposedCheckIn: '2026-12-04T01:00:00.000Z',
            reason: 'Thử gửi vào kỳ công đã khóa',
          },
          { actorId: 'user-emp-1' },
        ),
      ).rejects.toThrow(ConflictException);

      // Locked payslip -> 409
      m.payslipSync.assertPayrollMonthEditableForEmployees.mockRejectedValueOnce(
        new ConflictException('Phiếu lương tháng 2026-12 đã chốt'),
      );
      await expect(
        m.service.createCorrectionRequest(
          'emp-1',
          {
            requestType: 'MISSED_PUNCH',
            workDate: '2026-12-04',
            proposedCheckIn: '2026-12-04T01:00:00.000Z',
            reason: 'Thử gửi vào tháng đã chốt phiếu lương',
          },
          { actorId: 'user-emp-1' },
        ),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('BE-1: 3-source unified feed (CORRECTION + LEAVE + ATTENDANCE), deduplication, and attendance review/delete', () => {
    it('merges CORRECTION, LEAVE, and ATTENDANCE (exception + manual request), excludes normal attendance rows, deduplicates correction-originated items, and preserves independent same-day GPS exceptions', async () => {
      const m = makeBaseMocks();

      // 1) Approved LATE_ARRIVAL correction + 2) Approved OVERTIME correction (legacy untagged)
      m.setCorrections([
        {
          id: 'corr-late-1',
          employeeId: 'emp-1',
          attendanceId: 'att-dup-tagged',
          requestType: 'LATE_ARRIVAL',
          workDate: new Date('2026-12-02T00:00:00.000Z'),
          proposedCheckIn: new Date('2026-12-02T02:00:00.000Z'),
          proposedCheckOut: null,
          reason: 'Xin đi muộn có tag fromCorrectionId',
          evidencePhotoUrl: null,
          evidencePhotoUrls: [],
          status: 'APPROVED',
          reviewedById: 'user-admin',
          reviewedBy: { id: 'user-admin', fullName: 'Quản Trị Viên' },
          reviewedAt: new Date('2026-12-02T03:00:00.000Z'),
          reviewNote: 'OK',
          employee: {
            id: 'emp-1',
            employeeNo: 'NV001',
            fullName: 'Nguyễn Văn A',
            primaryBranchId: 'branch-a',
          },
          history: [
            {
              id: 'h-1',
              action: 'CREATED',
              actorId: 'user-emp-1',
              note: 'Xin đi muộn',
              createdAt: new Date('2026-12-02T01:00:00.000Z'),
            },
            {
              id: 'h-2',
              action: 'APPROVED',
              actorId: 'user-admin',
              note: 'OK',
              createdAt: new Date('2026-12-02T03:00:00.000Z'),
            },
          ],
          createdAt: new Date('2026-12-02T01:00:00.000Z'),
          updatedAt: new Date('2026-12-02T03:00:00.000Z'),
        },
        {
          id: 'corr-ot-legacy',
          employeeId: 'emp-1',
          attendanceId: 'att-dup-legacy',
          requestType: 'OVERTIME',
          workDate: new Date('2026-12-03T00:00:00.000Z'),
          proposedCheckIn: null,
          proposedCheckOut: null,
          overtimeMinutes: 60,
          overtimeApprovedMinutes: 60,
          reason: 'Xin tăng ca cũ trước khi có fromCorrectionId',
          evidencePhotoUrl: null,
          evidencePhotoUrls: [],
          status: 'APPROVED',
          reviewedById: 'user-admin',
          reviewedBy: { id: 'user-admin', fullName: 'Quản Trị Viên' },
          reviewedAt: new Date('2026-12-03T11:00:00.000Z'),
          reviewNote: 'Duyệt 60p',
          employee: {
            id: 'emp-1',
            employeeNo: 'NV001',
            fullName: 'Nguyễn Văn A',
            primaryBranchId: 'branch-a',
          },
          history: [],
          createdAt: new Date('2026-12-03T10:00:00.000Z'),
          updatedAt: new Date('2026-12-03T11:00:00.000Z'),
        },
        {
          id: 'corr-same-day-late',
          employeeId: 'emp-1',
          attendanceId: 'att-coexist-gps',
          requestType: 'LATE_ARRIVAL',
          workDate: new Date('2026-12-04T00:00:00.000Z'),
          proposedCheckIn: new Date('2026-12-04T02:00:00.000Z'),
          proposedCheckOut: null,
          reason: 'Xin đi muộn sáng 04/12',
          evidencePhotoUrl: null,
          evidencePhotoUrls: [],
          status: 'APPROVED',
          reviewedById: 'user-admin',
          reviewedBy: { id: 'user-admin', fullName: 'Quản Trị Viên' },
          reviewedAt: new Date('2026-12-04T02:30:00.000Z'),
          reviewNote: 'Duyệt',
          employee: {
            id: 'emp-1',
            employeeNo: 'NV001',
            fullName: 'Nguyễn Văn A',
            primaryBranchId: 'branch-a',
          },
          history: [],
          createdAt: new Date('2026-12-04T01:00:00.000Z'),
          updatedAt: new Date('2026-12-04T02:30:00.000Z'),
        },
      ]);

      (m.prisma.leaveRequest as { findMany: Mock }).findMany.mockResolvedValueOnce([
        {
          id: 'leave-be1',
          employeeId: 'emp-1',
          leaveTypeId: 'lt-annual',
          startDate: new Date('2026-12-20T00:00:00.000Z'),
          endDate: new Date('2026-12-21T00:00:00.000Z'),
          reason: 'Nghỉ phép gia đình',
          documentUrl: null,
          evidencePhotoUrls: [],
          status: 'PENDING',
          createdAt: new Date('2026-12-05T06:00:00.000Z'),
          updatedAt: new Date('2026-12-05T06:00:00.000Z'),
          employee: {
            id: 'emp-1',
            fullName: 'Nguyễn Văn A',
            employeeNo: 'NV001',
            primaryBranchId: 'branch-a',
            primaryBranch: { id: 'branch-a', name: 'Chi nhánh A' },
          },
          leaveType: { id: 'lt-annual', name: 'Nghỉ phép năm', requiresDoc: false },
          events: [],
        },
      ]);

      const baseEmp = {
        id: 'emp-1',
        fullName: 'Nguyễn Văn A',
        employeeNo: 'NV001',
        primaryBranchId: 'branch-a',
        primaryBranch: { id: 'branch-a', name: 'Chi nhánh A' },
        branchAssignments: [{ branchId: 'branch-a' }],
      };

      m.setAttendanceRows([
        // A) Normal daily attendance with only financial override -> MUST BE EXCLUDED
        {
          id: 'att-normal-override',
          employeeId: 'emp-1',
          workDate: new Date('2026-12-01T00:00:00.000Z'),
          checkInAt: new Date('2026-12-01T01:00:00.000Z'),
          checkOutAt: new Date('2026-12-01T10:00:00.000Z'),
          checkInLocationId: 'loc-a1',
          checkOutLocationId: 'loc-a1',
          approvalStatus: 'APPROVED',
          exceptionType: null,
          approvalRequestNote: null,
          approvalUpdate: { manualReward: 50000 },
          approvalEvidencePhotoUrls: [],
          manualWorkScheduleId: null,
          manualWorkScheduleName: null,
          approvalReviewedAt: null,
          approvalReviewedById: null,
          approvalReviewNote: null,
          deviceInfo: null,
          createdAt: new Date('2026-12-01T01:00:00.000Z'),
          employee: baseEmp,
          sessions: [],
        },
        // B) Duplicate attendance written by reviewCorrectionRequest (tagged with fromCorrectionId) -> MUST BE DEDUPED OUT
        {
          id: 'att-dup-tagged',
          employeeId: 'emp-1',
          workDate: new Date('2026-12-02T00:00:00.000Z'),
          checkInAt: null,
          checkOutAt: null,
          checkInLocationId: null,
          checkOutLocationId: null,
          approvalStatus: 'APPROVED',
          exceptionType: null,
          approvalRequestNote: null,
          approvalUpdate: {
            items: [
              {
                type: 'LATE_ARRIVAL',
                decision: 'APPROVED',
                fromCorrectionId: 'corr-late-1',
                source: 'CORRECTION',
              },
            ],
            latePenaltyWaived: true,
          },
          approvalEvidencePhotoUrls: [],
          manualWorkScheduleId: null,
          manualWorkScheduleName: null,
          approvalReviewedAt: null,
          approvalReviewedById: null,
          approvalReviewNote: null,
          deviceInfo: null,
          createdAt: new Date('2026-12-02T03:00:00.000Z'),
          employee: baseEmp,
          sessions: [],
        },
        // C) Legacy duplicate attendance written BEFORE fromCorrectionId existed -> MUST BE DEDUPED OUT
        {
          id: 'att-dup-legacy',
          employeeId: 'emp-1',
          workDate: new Date('2026-12-03T00:00:00.000Z'),
          checkInAt: null,
          checkOutAt: null,
          checkInLocationId: null,
          checkOutLocationId: null,
          approvalStatus: 'APPROVED',
          exceptionType: null,
          approvalRequestNote: null,
          approvalUpdate: {
            items: [
              {
                type: 'OVERTIME',
                decision: 'APPROVED',
                overtimeMinutes: 60,
                overtimeApprovedMinutes: 60,
              },
            ],
          },
          approvalEvidencePhotoUrls: [],
          manualWorkScheduleId: null,
          manualWorkScheduleName: null,
          approvalReviewedAt: null,
          approvalReviewedById: null,
          approvalReviewNote: null,
          deviceInfo: null,
          createdAt: new Date('2026-12-03T11:00:00.000Z'),
          employee: baseEmp,
          sessions: [],
        },
        // D) Same day has BOTH approved LATE_ARRIVAL correction AND independent GPS_UNAVAILABLE exception -> MUST KEEP GPS!
        {
          id: 'att-coexist-gps',
          employeeId: 'emp-1',
          workDate: new Date('2026-12-04T00:00:00.000Z'),
          checkInAt: new Date('2026-12-04T02:05:00.000Z'),
          checkOutAt: null,
          checkInLocationId: 'loc-a1',
          checkOutLocationId: null,
          approvalStatus: 'PENDING',
          exceptionType: 'GPS_UNAVAILABLE',
          approvalRequestNote: 'Mất tín hiệu GPS trong tầng hầm',
          approvalUpdate: {
            items: [
              {
                type: 'LATE_ARRIVAL',
                decision: 'APPROVED',
                fromCorrectionId: 'corr-same-day-late',
                source: 'CORRECTION',
              },
              {
                type: 'GPS_UNAVAILABLE',
                decision: 'PENDING',
                branchLocationId: 'loc-a1',
              },
            ],
            appliesTo: 'CHECK_IN',
          },
          approvalEvidencePhotoUrls: ['attendance/emp-1/gps-proof.jpg'],
          manualWorkScheduleId: 'sched-full',
          manualWorkScheduleName: 'Ca Hành Chính',
          approvalReviewedAt: null,
          approvalReviewedById: null,
          approvalReviewNote: null,
          deviceInfo: null,
          createdAt: new Date('2026-12-04T02:10:00.000Z'),
          employee: baseEmp,
          sessions: [
            {
              id: 'sess-gps',
              sequence: 1,
              checkInAt: new Date('2026-12-04T02:05:00.000Z'),
              checkOutAt: null,
              checkInLocationId: 'loc-a1',
              checkOutLocationId: null,
            },
          ],
        },
        // E) Manual attendance request (FACE_UNRECOGNIZED, NEEDS_MORE_INFO) -> MUST APPEAR!
        {
          id: 'att-manual-face',
          employeeId: 'emp-1',
          workDate: new Date('2026-12-05T00:00:00.000Z'),
          checkInAt: new Date('2026-12-05T01:05:00.000Z'),
          checkOutAt: null,
          checkInLocationId: 'loc-a1',
          checkOutLocationId: null,
          approvalStatus: 'PENDING',
          exceptionType: 'FACE_UNRECOGNIZED',
          approvalRequestNote: 'Chấm công thủ công do ngược sáng',
          approvalUpdate: {
            reviewState: 'NEEDS_MORE_INFO',
            items: [
              {
                type: 'FACE_UNRECOGNIZED',
                decision: 'PENDING',
                targetEmployeeId: 'emp-1',
              },
            ],
            appliesTo: 'CHECK_IN',
            targetEmployeeId: 'emp-1',
          },
          approvalEvidencePhotoUrls: [],
          manualWorkScheduleId: 'sched-full',
          manualWorkScheduleName: 'Ca Hành Chính',
          approvalReviewedAt: null,
          approvalReviewedById: null,
          approvalReviewNote: 'Chụp lại rõ mặt',
          deviceInfo: { manualAttendance: true },
          createdAt: new Date('2026-12-05T05:00:00.000Z'),
          employee: baseEmp,
          sessions: [],
        },
      ]);

      const feed = (await m.service.listWorkApprovalRequests(
        {},
        { includeLeave: true },
      )) as UnifiedWorkApprovalItem[];

      const ids = feed.map((item) => `${item.source}:${item.id}`);
      expect(ids).toEqual([
        'LEAVE:leave-be1',
        'ATTENDANCE:att-manual-face',
        'ATTENDANCE:att-coexist-gps',
        'CORRECTION:corr-same-day-late',
        'CORRECTION:corr-ot-legacy',
        'CORRECTION:corr-late-1',
      ]);

      // Verify GPS coexistence item has presigned evidence + approvalItems stripped of correction duplicate
      const gpsItem = feed.find((i) => i.id === 'att-coexist-gps')!;
      expect(gpsItem.requestType).toBe('GPS_UNAVAILABLE');
      expect(gpsItem.evidencePhoto).toBe('https://cdn.local/signed/attendance/emp-1/gps-proof.jpg');
      expect(gpsItem.approvalItems?.map((x) => x.type)).toEqual(['GPS_UNAVAILABLE']);
      expect(gpsItem.attendanceApproval?.appliesTo).toBe('CHECK_IN');

      // Verify manual attendance item maps NEEDS_MORE_INFO & isManualAttendance
      const manualItem = feed.find((i) => i.id === 'att-manual-face')!;
      expect(manualItem.status).toBe('NEEDS_MORE_INFO');
      expect(manualItem.requestType).toBe('FACE_UNRECOGNIZED');
      expect(manualItem.attendanceApproval?.isManualAttendance).toBe(true);

      // Verify actorName hydrated in CORRECTION history (BE-5)
      const corrLate = feed.find((i) => i.id === 'corr-late-1')!;
      expect(corrLate.history).toEqual([
        expect.objectContaining({ actorId: 'user-emp-1', actorName: 'Nguyễn Văn A' }),
        expect.objectContaining({ actorId: 'user-admin', actorName: 'Quản Trị Viên' }),
      ]);
    });

    it('supports unified review & delete for source=attendance (including CANCEL_APPROVAL, owner withdraw, and non-owner 403)', async () => {
      const m = makeBaseMocks();
      const baseEmp = {
        id: 'emp-1',
        fullName: 'Nguyễn Văn A',
        employeeNo: 'NV001',
        primaryBranchId: 'branch-a',
        primaryBranch: { id: 'branch-a', name: 'Chi nhánh A' },
        branchAssignments: [{ branchId: 'branch-a' }],
      };
      m.setAttendanceRows([
        {
          id: 'att-rev-1',
          employeeId: 'emp-1',
          workDate: new Date('2026-12-04T00:00:00.000Z'),
          checkInAt: new Date('2026-12-04T01:00:00.000Z'),
          checkOutAt: null,
          checkInLocationId: 'loc-a1',
          checkOutLocationId: null,
          approvalStatus: 'PENDING',
          exceptionType: 'GPS_UNAVAILABLE',
          approvalRequestNote: 'Lỗi GPS ngoài cửa hàng',
          approvalUpdate: {
            items: [{ type: 'GPS_UNAVAILABLE', decision: 'PENDING', branchLocationId: 'loc-a1' }],
            appliesTo: 'CHECK_IN',
          },
          approvalEvidencePhotoUrls: [],
          manualWorkScheduleId: null,
          manualWorkScheduleName: null,
          approvalReviewedAt: null,
          approvalReviewedById: null,
          approvalReviewNote: null,
          deviceInfo: null,
          createdAt: new Date('2026-12-04T01:00:00.000Z'),
          employee: baseEmp,
          sessions: [],
        },
      ]);

      const controller = new AttendanceController(
        m.service,
        {} as unknown as SchedulesService,
        {} as unknown as WorkRosterService,
      );

      const adminUser: RequestUser = {
        id: 'user-admin',
        email: 'admin@nexus.local',
        roles: ['admin'],
        permissions: ['attendance:read', 'attendance:review', 'attendance:delete'],
        permissionScopes: {
          'attendance:read': 'ALL',
          'attendance:review': 'ALL',
          'attendance:delete': 'ALL',
        },
        isSuperAdmin: true,
      };
      const otherEmployee: RequestUser = {
        id: 'user-emp-2',
        email: 'emp2@nexus.local',
        roles: ['employee'],
        permissions: ['attendance:read', 'attendance:create'],
        permissionScopes: { 'attendance:read': 'SELF', 'attendance:create': 'SELF' },
        employeeId: 'emp-2',
      };
      const ownerEmployee: RequestUser = {
        id: 'user-emp-1',
        email: 'emp1@nexus.local',
        roles: ['employee'],
        permissions: ['attendance:read', 'attendance:create'],
        permissionScopes: { 'attendance:read': 'SELF', 'attendance:create': 'SELF' },
        employeeId: 'emp-1',
      };

      // Approve via unified endpoint -> notifies employee with ATTENDANCE_APPROVAL_APPROVED
      const approved = await controller.reviewWorkApprovalRequest(
        'attendance',
        'att-rev-1',
        { decision: 'APPROVED', note: 'OK GPS' },
        adminUser,
      );
      expect(approved.source).toBe('ATTENDANCE');
      expect(approved.status).toBe('APPROVED');
      expect(m.notifications.notifyEmployee).toHaveBeenCalledWith(
        'emp-1',
        expect.objectContaining({
          type: 'ATTENDANCE_APPROVAL_APPROVED',
          data: expect.objectContaining({
            attendanceId: 'att-rev-1',
            actionUrl: '/dashboard/phe-duyet?attendanceId=att-rev-1',
          }),
        }),
      );

      // Owner cannot withdraw already APPROVED attendance request -> 409
      await expect(
        controller.deleteWorkApprovalRequest('attendance', 'att-rev-1', ownerEmployee),
      ).rejects.toThrow(ConflictException);

      // Cancel approval -> returns to PENDING & notifies employee with ATTENDANCE_APPROVAL_CANCELLED
      const cancelled = await controller.reviewWorkApprovalRequest(
        'attendance',
        'att-rev-1',
        { decision: 'CANCEL_APPROVAL', note: 'Kiểm tra lại' },
        adminUser,
      );
      expect(cancelled.status).toBe('PENDING');
      expect(m.notifications.notifyEmployee).toHaveBeenCalledWith(
        'emp-1',
        expect.objectContaining({
          type: 'ATTENDANCE_APPROVAL_CANCELLED',
          data: expect.objectContaining({ attendanceId: 'att-rev-1' }),
        }),
      );

      // Non-owner cannot withdraw -> 403
      await expect(
        controller.deleteWorkApprovalRequest('attendance', 'att-rev-1', otherEmployee),
      ).rejects.toThrow(ForbiddenException);

      // Owner withdraws PENDING attendance request -> succeeds
      const deleted = await controller.deleteWorkApprovalRequest(
        'attendance',
        'att-rev-1',
        ownerEmployee,
      );
      expect(deleted).toEqual({ success: true, id: 'att-rev-1', source: 'ATTENDANCE' });
    });
  });

  describe('BE-2: GET /attendance/correction-requests/:id with strict SELF/BRANCH/ALL scope & actorName', () => {
    it('enforces SELF, BRANCH (including cross-branch work), ALL, 403, and 404 while hydrating actorName', async () => {
      const m = makeBaseMocks();
      m.setCorrections([
        {
          id: 'corr-detail-1',
          employeeId: 'emp-1',
          attendanceId: 'att-1',
          requestType: 'SCHEDULE_CHANGE',
          workDate: new Date('2026-12-04T00:00:00.000Z'),
          workScheduleId: 'sched-full',
          workSchedule: {
            id: 'sched-full',
            name: 'Ca Hành Chính',
            startTime: '08:00',
            endTime: '17:00',
            secondStartTime: null,
            secondEndTime: null,
          },
          branchId: 'branch-b',
          branch: { id: 'branch-b', name: 'Chi nhánh B' },
          branchLocationId: 'loc-b1',
          branchLocation: { id: 'loc-b1', name: 'Điểm B1', branchId: 'branch-b' },
          secondBranchId: null,
          secondBranch: null,
          secondBranchLocationId: null,
          secondBranchLocation: null,
          proposedCheckIn: null,
          proposedCheckOut: null,
          proposedCheckIn2: null,
          proposedCheckOut2: null,
          overtimeMinutes: null,
          overtimeApprovedMinutes: null,
          reason: 'Đi làm hộ chi nhánh B',
          evidencePhotoUrl: 'attendance/emp-1/d1.jpg',
          evidencePhotoUrls: ['attendance/emp-1/d1.jpg'],
          status: 'PENDING',
          reviewedById: null,
          reviewedBy: null,
          reviewedAt: null,
          reviewNote: null,
          employee: {
            id: 'emp-1',
            employeeNo: 'NV001',
            fullName: 'Nguyễn Văn A',
            primaryBranchId: 'branch-a',
          },
          history: [
            {
              id: 'h-d1',
              action: 'CREATED',
              actorId: 'user-emp-1',
              note: 'Tạo đơn',
              createdAt: new Date('2026-12-04T01:00:00.000Z'),
            },
          ],
          createdAt: new Date('2026-12-04T01:00:00.000Z'),
          updatedAt: new Date('2026-12-04T01:00:00.000Z'),
        },
      ]);

      const controller = new AttendanceController(
        m.service,
        {} as unknown as SchedulesService,
        {} as unknown as WorkRosterService,
      );

      const selfOwner: RequestUser = {
        id: 'user-emp-1',
        email: 'emp1@nexus.local',
        roles: ['employee'],
        permissions: ['attendance:read'],
        permissionScopes: { 'attendance:read': 'SELF' },
        employeeId: 'emp-1',
      };
      const selfOther: RequestUser = {
        id: 'user-emp-2',
        email: 'emp2@nexus.local',
        roles: ['employee'],
        permissions: ['attendance:read'],
        permissionScopes: { 'attendance:read': 'SELF' },
        employeeId: 'emp-2',
      };
      const branchBMgr: RequestUser = {
        id: 'user-mgr-b',
        email: 'mgrb@nexus.local',
        roles: ['manager'],
        permissions: ['attendance:review'], // review-only, no attendance:read!
        permissionScopes: { 'attendance:review': 'BRANCH' },
        branchAssignments: [
          { branchId: 'branch-b', effectiveFrom: new Date('2026-01-01'), effectiveTo: null },
        ],
      };
      const branchCMgr: RequestUser = {
        id: 'user-mgr-c',
        email: 'mgrc@nexus.local',
        roles: ['manager'],
        permissions: ['attendance:read'],
        permissionScopes: { 'attendance:read': 'BRANCH' },
        branchAssignments: [
          { branchId: 'branch-c', effectiveFrom: new Date('2026-01-01'), effectiveTo: null },
        ],
      };

      // Owner SELF -> 200 with actorName & presigned evidence
      const ownDetail = await controller.getCorrectionRequestById('corr-detail-1', selfOwner);
      expect(ownDetail.id).toBe('corr-detail-1');
      expect(ownDetail.evidencePhotos).toEqual([
        'https://cdn.local/signed/attendance/emp-1/d1.jpg',
      ]);
      expect(ownDetail.history[0].actorName).toBe('Nguyễn Văn A');

      // Another SELF employee -> 403
      await expect(controller.getCorrectionRequestById('corr-detail-1', selfOther)).rejects.toThrow(
        ForbiddenException,
      );

      // Manager of cross-branch branch-b (even with attendance:review only) -> 200
      const mgrBDetail = await controller.getCorrectionRequestById('corr-detail-1', branchBMgr);
      expect(mgrBDetail.id).toBe('corr-detail-1');

      // Manager of unrelated branch-c -> 403
      (m.prisma.employee as { findFirst: Mock }).findFirst.mockResolvedValueOnce(null);
      await expect(
        controller.getCorrectionRequestById('corr-detail-1', branchCMgr),
      ).rejects.toThrow(ForbiddenException);

      // Non-existent ID -> 404
      await expect(controller.getCorrectionRequestById('missing-id', selfOwner)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('BE-3 & BE-4: Leave-only RBAC, HR ALL read-only, past-month BRANCH scope, countsByStatus, pagination, multi-status & view modes', () => {
    it('allows leave-only users (no attendance:*) to fetch LEAVE rows, blocks source=CORRECTION with 403, lets HR read ALL, and fixes BRANCH past-month scope', async () => {
      const m = makeBaseMocks();
      const leaveFindMany = (m.prisma.leaveRequest as { findMany: Mock }).findMany;
      const corrFindMany = (m.prisma.attendanceCorrectionRequest as { findMany: Mock }).findMany;

      leaveFindMany.mockResolvedValue([
        {
          id: 'leave-only-1',
          employeeId: 'emp-1',
          leaveTypeId: 'lt-annual',
          startDate: new Date('2026-12-10T00:00:00.000Z'),
          endDate: new Date('2026-12-10T00:00:00.000Z'),
          reason: 'Nghỉ phép cá nhân',
          documentUrl: null,
          evidencePhotoUrls: [],
          status: 'PENDING',
          createdAt: new Date('2026-12-05T02:00:00.000Z'),
          updatedAt: new Date('2026-12-05T02:00:00.000Z'),
          employee: {
            id: 'emp-1',
            fullName: 'Nguyễn Văn A',
            employeeNo: 'NV001',
            primaryBranchId: 'branch-a',
            primaryBranch: { id: 'branch-a', name: 'Chi nhánh A' },
          },
          leaveType: { id: 'lt-annual', name: 'Nghỉ phép năm', requiresDoc: false },
          events: [],
        },
      ]);

      const controller = new AttendanceController(
        m.service,
        {} as unknown as SchedulesService,
        {} as unknown as WorkRosterService,
      );

      const leaveOnlyUser: RequestUser = {
        id: 'user-leave-only',
        email: 'leaveonly@nexus.local',
        roles: ['leave-viewer'],
        permissions: ['leave:read', 'leave:create'],
        permissionScopes: { 'leave:read': 'SELF', 'leave:create': 'SELF' },
        employeeId: 'emp-1',
      };

      // Leave-only user calling unified endpoint -> 200 with LEAVE only
      const leaveOnlyFeed = (await controller.listWorkApprovalRequests(
        {},
        leaveOnlyUser,
      )) as Array<{ source: string }>;
      expect(leaveOnlyFeed).toHaveLength(1);
      expect(leaveOnlyFeed[0].source).toBe('LEAVE');
      expect(corrFindMany).not.toHaveBeenCalled();

      // Leave-only user explicitly requesting CORRECTION or ATTENDANCE -> 403
      await expect(
        controller.listWorkApprovalRequests({ source: 'CORRECTION' }, leaveOnlyUser),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        controller.listWorkApprovalRequests({ source: 'ATTENDANCE' }, leaveOnlyUser),
      ).rejects.toThrow(ForbiddenException);

      // HR user with ALL read-only (no approve/review) sees ALL company in view=all, 0 in view=actionable
      const hrUser: RequestUser = {
        id: 'user-hr',
        email: 'hr@nexus.local',
        roles: ['hr'],
        permissions: ['attendance:read', 'leave:read'],
        permissionScopes: { 'attendance:read': 'ALL', 'leave:read': 'ALL' },
        employeeId: 'emp-hr',
      };
      const hrAll = (await controller.listWorkApprovalRequests(
        { view: 'all' },
        hrUser,
      )) as Array<unknown>;
      expect(hrAll.length).toBeGreaterThanOrEqual(1);
      // Verify HR query did NOT restrict to SELF employeeId
      expect(leaveFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [{ status: { not: 'DELETED' } }] },
        }),
      );
      const hrActionable = (await controller.listWorkApprovalRequests(
        { view: 'actionable', includeMeta: 'true' },
        hrUser,
      )) as WorkApprovalListResponse;
      expect(hrActionable.total).toBe(0);
      expect(hrActionable.countsByStatus.ALL).toBe(0);

      // BRANCH manager whose assignment ended last month calls without from/to -> still gets branch-b!
      const pastBranchMgr: RequestUser = {
        id: 'user-mgr-past',
        email: 'mgrpast@nexus.local',
        roles: ['manager'],
        permissions: ['attendance:read', 'attendance:review'],
        permissionScopes: { 'attendance:read': 'BRANCH', 'attendance:review': 'BRANCH' },
        branchAssignments: [
          {
            branchId: 'branch-b',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            effectiveTo: new Date('2026-11-30T23:59:59.000Z'),
          },
        ],
      };
      corrFindMany.mockClear();
      await controller.listWorkApprovalRequests({}, pastBranchMgr);
      expect(corrFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            AND: expect.arrayContaining([
              expect.objectContaining({
                OR: expect.arrayContaining([{ branchId: { in: ['branch-b'] } }]),
              }),
            ]),
          }),
        }),
      );
    });

    it('computes accurate countsByStatus before status filter, paginates, filters multi-status, and enforces mine=true / view=actionable', async () => {
      const m = makeBaseMocks();
      m.setCorrections([
        {
          id: 'c-pending-1',
          employeeId: 'emp-1',
          attendanceId: null,
          requestType: 'MISSED_PUNCH',
          workDate: new Date('2026-12-01T00:00:00.000Z'),
          reason: 'Pending 1',
          status: 'PENDING',
          evidencePhotoUrls: [],
          employee: {
            id: 'emp-1',
            employeeNo: 'NV001',
            fullName: 'Nguyễn Văn A',
            primaryBranchId: 'branch-a',
          },
          history: [],
          createdAt: new Date('2026-12-05T05:00:00.000Z'),
          updatedAt: new Date('2026-12-05T05:00:00.000Z'),
        },
        {
          id: 'c-nmi-1',
          employeeId: 'emp-1',
          attendanceId: null,
          requestType: 'MISSED_PUNCH',
          workDate: new Date('2026-12-02T00:00:00.000Z'),
          reason: 'Needs info 1',
          status: 'NEEDS_MORE_INFO',
          evidencePhotoUrls: [],
          employee: {
            id: 'emp-1',
            employeeNo: 'NV001',
            fullName: 'Nguyễn Văn A',
            primaryBranchId: 'branch-a',
          },
          history: [],
          createdAt: new Date('2026-12-05T04:00:00.000Z'),
          updatedAt: new Date('2026-12-05T04:00:00.000Z'),
        },
        {
          id: 'c-approved-1',
          employeeId: 'emp-2',
          attendanceId: null,
          requestType: 'LATE_ARRIVAL',
          workDate: new Date('2026-12-03T00:00:00.000Z'),
          reason: 'Approved 1',
          status: 'APPROVED',
          evidencePhotoUrls: [],
          employee: {
            id: 'emp-2',
            employeeNo: 'NV002',
            fullName: 'Trần Thị B',
            primaryBranchId: 'branch-b',
          },
          history: [],
          createdAt: new Date('2026-12-05T03:00:00.000Z'),
          updatedAt: new Date('2026-12-05T03:00:00.000Z'),
        },
        {
          id: 'c-rejected-1',
          employeeId: 'emp-2',
          attendanceId: null,
          requestType: 'OVERTIME',
          workDate: new Date('2026-12-04T00:00:00.000Z'),
          reason: 'Rejected 1',
          status: 'REJECTED',
          evidencePhotoUrls: [],
          employee: {
            id: 'emp-2',
            employeeNo: 'NV002',
            fullName: 'Trần Thị B',
            primaryBranchId: 'branch-b',
          },
          history: [],
          createdAt: new Date('2026-12-05T02:00:00.000Z'),
          updatedAt: new Date('2026-12-05T02:00:00.000Z'),
        },
      ]);

      (m.prisma.leaveRequest as { findMany: Mock }).findMany.mockResolvedValue([
        {
          id: 'l-withdrawn-1',
          employeeId: 'emp-1',
          leaveTypeId: 'lt-annual',
          startDate: new Date('2026-12-10T00:00:00.000Z'),
          endDate: new Date('2026-12-10T00:00:00.000Z'),
          reason: 'Rút đơn nghỉ',
          documentUrl: null,
          evidencePhotoUrls: [],
          status: 'WITHDRAWN',
          createdAt: new Date('2026-12-05T01:00:00.000Z'),
          updatedAt: new Date('2026-12-05T01:00:00.000Z'),
          employee: {
            id: 'emp-1',
            fullName: 'Nguyễn Văn A',
            employeeNo: 'NV001',
            primaryBranchId: 'branch-a',
            primaryBranch: { id: 'branch-a', name: 'Chi nhánh A' },
          },
          leaveType: { id: 'lt-annual', name: 'Nghỉ phép năm', requiresDoc: false },
          events: [],
        },
      ]);

      const controller = new AttendanceController(
        m.service,
        {} as unknown as SchedulesService,
        {} as unknown as WorkRosterService,
      );

      const adminUser: RequestUser = {
        id: 'user-admin',
        email: 'admin@nexus.local',
        roles: ['admin'],
        permissions: ['attendance:read', 'attendance:review', 'leave:read', 'leave:approve'],
        permissionScopes: {
          'attendance:read': 'ALL',
          'attendance:review': 'ALL',
          'leave:read': 'ALL',
          'leave:approve': 'ALL',
        },
        employeeId: null,
        isSuperAdmin: true,
      };

      // Filter status=PENDING,NEEDS_MORE_INFO with /summary -> items has 2, countsByStatus has ALL 5!
      const summary = (await controller.workApprovalRequestsSummary(
        { status: 'PENDING,NEEDS_MORE_INFO', page: 1, pageSize: 1 },
        adminUser,
      )) as WorkApprovalListResponse;

      expect(summary.total).toBe(2);
      expect(summary.page).toBe(1);
      expect(summary.pageSize).toBe(1);
      expect(summary.totalPages).toBe(2);
      expect(summary.items).toHaveLength(1);
      expect(summary.items[0].id).toBe('c-pending-1');
      expect(summary.countsByStatus).toEqual({
        ALL: 5,
        PENDING: 1,
        NEEDS_MORE_INFO: 1,
        APPROVED: 1,
        REJECTED: 1,
        WITHDRAWN: 1,
      });

      // Page 2 returns the NEEDS_MORE_INFO item
      const page2 = (await controller.listWorkApprovalRequests(
        { status: 'PENDING,NEEDS_MORE_INFO', page: 2, pageSize: 1 },
        adminUser,
      )) as WorkApprovalListResponse;
      expect(page2.items).toHaveLength(1);
      expect(page2.items[0].id).toBe('c-nmi-1');

      // mine=true for admin with employeeId === null -> returns 0
      const adminMine = (await controller.listWorkApprovalRequests(
        { mine: 'true', includeMeta: 'true' },
        adminUser,
      )) as WorkApprovalListResponse;
      expect(adminMine.total).toBe(0);
      expect(adminMine.items).toEqual([]);
    });
  });

  describe('BE-5 & BE-6: Manual attendance notification & reviewing CORRECTION in NEEDS_MORE_INFO', () => {
    it('sends ATTENDANCE_APPROVAL_SUBMITTED with actionUrl on createManualAttendanceRequest', async () => {
      const m = makeBaseMocks();
      const created = await m.service.createManualAttendanceRequest(
        {
          employeeId: 'emp-1',
          action: 'CHECK_IN',
          workScheduleId: 'sched-full',
          branchLocationId: 'loc-a1',
          exceptionType: 'FACE_UNRECOGNIZED',
          reason: 'Không nhận diện được khuôn mặt do tối',
          photo: 'data:image/jpeg;base64,abc',
        },
        { actorId: 'user-emp-1' },
      );

      expect(m.notifications.notifyPermission).toHaveBeenCalledWith(
        'attendance:review',
        expect.objectContaining({
          type: 'ATTENDANCE_APPROVAL_SUBMITTED',
          data: expect.objectContaining({
            attendanceId: created.id,
            employeeId: 'emp-1',
            actionUrl: `/dashboard/phe-duyet?attendanceId=${created.id}`,
          }),
        }),
        'user-emp-1',
      );
    });

    it('allows approving a CORRECTION request directly from NEEDS_MORE_INFO status and tags fromCorrectionId', async () => {
      const m = makeBaseMocks();
      const created = await m.service.createCorrectionRequest(
        'emp-1',
        {
          requestType: 'LATE_ARRIVAL',
          workDate: '2026-12-12',
          proposedCheckIn: '2026-12-12T02:00:00.000Z',
          reason: 'Xin đi muộn do tắc đường',
          evidencePhotos: ['data:image/jpeg;base64,img1'],
        },
        { actorId: 'user-emp-1' },
      );

      // Step 1: Manager requests more info -> status becomes NEEDS_MORE_INFO
      const nmi = await m.service.reviewCorrectionRequest(
        created.id,
        { decision: 'NEEDS_MORE_INFO', note: 'Cho xin thêm lý do' },
        { actorId: 'user-admin' },
      );
      expect(nmi.status).toBe('NEEDS_MORE_INFO');

      // Step 2: Manager approves directly from NEEDS_MORE_INFO (BE-6) -> succeeds!
      const approved = await m.service.reviewCorrectionRequest(
        created.id,
        { decision: 'APPROVED', note: 'Nhân viên đã giải trình trực tiếp' },
        { actorId: 'user-admin' },
      );
      expect(approved.status).toBe('APPROVED');
      expect(m.notifications.notifyEmployee).toHaveBeenLastCalledWith(
        'emp-1',
        expect.objectContaining({
          type: 'ATTENDANCE_CORRECTION_APPROVED',
          data: expect.objectContaining({
            correctionId: created.id,
            actionUrl: `/dashboard/phe-duyet?correctionId=${created.id}`,
          }),
        }),
      );
      const resolvedNmi = resolveAttendanceDayFromInputs({
        employeeId: 'emp-1',
        workDate: '2026-12-12',
        timezone: 'Asia/Ho_Chi_Minh',
        correctionRequests: [approved as never],
      });
      expect(resolvedNmi.effective.latePenaltyWaived).toBe(true);
      expect(resolvedNmi.appliedSources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            source: 'CORRECTION',
            requestId: created.id,
            requestType: 'LATE_ARRIVAL',
          }),
        ]),
      );

      // Step 3: Reviewing an already APPROVED request still throws 400
      await expect(
        m.service.reviewCorrectionRequest(
          created.id,
          { decision: 'REJECTED' },
          { actorId: 'user-admin' },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('Stage 4 QA regressions: independent ATTENDANCE review & lock guards', () => {
    it('approves an independent GPS_UNAVAILABLE attendance approval without tripping over prior approved OVERTIME correction items', async () => {
      const m = makeBaseMocks();
      const att = {
        id: 'att-coexist',
        employeeId: 'emp-1',
        workDate: new Date('2026-11-12T00:00:00.000Z'),
        approvalStatus: 'PENDING' as const,
        exceptionType: 'GPS_UNAVAILABLE',
        approvalRequestNote: 'GPS lost',
        approvalUpdate: {
          items: [
            {
              type: 'LATE_ARRIVAL',
              decision: 'APPROVED',
              fromCorrectionId: 'corr-late',
              source: 'CORRECTION',
            },
            {
              type: 'OVERTIME',
              decision: 'APPROVED',
              overtimeMinutes: 120,
              overtimeApprovedMinutes: 90,
              fromCorrectionId: 'corr-ot',
              source: 'CORRECTION',
            },
            {
              type: 'GPS_UNAVAILABLE',
              decision: 'PENDING',
              branchLocationId: 'loc-a1',
            },
          ],
        },
        approvalEvidencePhotoUrls: [],
        latePenaltyWaived: true,
        sessions: [],
      };
      const prismaMock = m.prisma as unknown as {
        attendance: { findUniqueOrThrow: Mock; update: Mock };
      };
      prismaMock.attendance.findUniqueOrThrow = vi.fn().mockResolvedValue(att);
      prismaMock.attendance.update = vi.fn().mockImplementation(async ({ data }) => ({
        ...att,
        ...data,
        employee: { id: 'emp-1', fullName: 'Emp 1', employeeNo: 'E01' },
      }));

      const reviewed = await m.service.reviewApproval(
        'att-coexist',
        { decision: 'APPROVED', note: 'GPS verified' },
        { actorId: 'user-admin' },
      );

      expect(reviewed.approvalStatus).toBe('APPROVED');
      const updatePayload = reviewed.approvalUpdate as {
        items?: Array<{
          type: string;
          decision: string;
          overtimeApprovedMinutes?: number;
          fromCorrectionId?: string;
        }>;
      };
      const otItem = updatePayload.items?.find((i) => i.type === 'OVERTIME');
      const gpsItem = updatePayload.items?.find((i) => i.type === 'GPS_UNAVAILABLE');
      expect(otItem?.overtimeApprovedMinutes).toBe(90);
      expect(otItem?.fromCorrectionId).toBe('corr-ot');
      expect(gpsItem?.decision).toBe('APPROVED');
    });

    it('blocks removeApprovalRequest with 409 Conflict when TimesheetPeriod is LOCKED', async () => {
      const m = makeBaseMocks();
      const prismaMock = m.prisma as unknown as {
        attendance: { findUniqueOrThrow: Mock };
        timesheetPeriod: { findMany: Mock };
      };
      prismaMock.attendance.findUniqueOrThrow = vi.fn().mockResolvedValue({
        id: 'att-locked',
        employeeId: 'emp-1',
        workDate: new Date('2027-09-13T00:00:00.000Z'),
        approvalRequestNote: 'GPS lost',
        approvalStatus: 'PENDING',
        approvalUpdate: null,
        approvalEvidencePhotoUrls: [],
        manualWorkScheduleId: null,
        latePenaltyWaived: false,
        deviceInfo: null,
        checkInPhotoUrl: null,
        checkOutPhotoUrl: null,
        sessions: [],
      });
      prismaMock.timesheetPeriod.findMany = vi.fn().mockResolvedValue([
        {
          startDate: new Date('2027-09-01T00:00:00.000Z'),
          endDate: new Date('2027-09-30T00:00:00.000Z'),
        },
      ]);

      await expect(
        m.service.removeApprovalRequest('att-locked', { actorId: 'user-admin' }),
      ).rejects.toThrow(ConflictException);
    });

    it('supports Duyệt lại (CANCEL_APPROVAL) from both APPROVED and REJECTED on CORRECTION and ATTENDANCE', async () => {
      const m = makeBaseMocks();
      const baseEmp = {
        id: 'emp-1',
        fullName: 'Nguyễn Văn A',
        employeeNo: 'NV001',
        primaryBranchId: 'branch-a',
        primaryBranch: { id: 'branch-a', name: 'Chi nhánh A' },
        branchAssignments: [{ branchId: 'branch-a' }],
      };

      // 1) CORRECTION: create -> APPROVED -> CANCEL_APPROVAL (PENDING) -> REJECTED -> CANCEL_APPROVAL (PENDING)
      const createdCorr = await m.service.createCorrectionRequest(
        'emp-1',
        {
          requestType: 'LATE_ARRIVAL',
          workDate: '2026-12-03',
          workScheduleId: 'sched-full',
          branchId: 'branch-a',
          proposedCheckIn: '2026-12-03T01:30:00.000Z',
          reason: 'Xin đi muộn kẹt xe buổi sáng',
          evidencePhotos: ['data:image/jpeg;base64,/9j/4AAQ'],
        },
        { actorId: 'user-emp-1' },
      );

      const approvedCorr = await m.service.reviewCorrectionRequest(
        createdCorr.id,
        { decision: 'APPROVED', note: 'Duyệt lần 1' },
        { actorId: 'user-admin' },
      );
      expect(approvedCorr.status).toBe('APPROVED');

      const controller = new AttendanceController(
        m.service,
        {} as unknown as SchedulesService,
        {} as unknown as WorkRosterService,
      );
      const adminUser: RequestUser = {
        id: 'user-admin',
        email: 'admin@nexus.local',
        roles: ['admin'],
        permissions: ['attendance:read', 'attendance:review', 'attendance:delete'],
        permissionScopes: {
          'attendance:read': 'ALL',
          'attendance:review': 'ALL',
          'attendance:delete': 'ALL',
        },
        isSuperAdmin: true,
      };

      const reopenedFromApproved = await controller.reviewWorkApprovalRequest(
        'correction',
        createdCorr.id,
        { decision: 'CANCEL_APPROVAL', note: 'Mở duyệt lại' },
        adminUser,
      );
      expect(reopenedFromApproved.status).toBe('PENDING');

      const rejectedCorr = await controller.reviewWorkApprovalRequest(
        'correction',
        createdCorr.id,
        { decision: 'REJECTED', note: 'Từ chối nhầm' },
        adminUser,
      );
      expect(rejectedCorr.status).toBe('REJECTED');

      const reopenedFromRejected = await controller.reviewWorkApprovalRequest(
        'correction',
        createdCorr.id,
        { decision: 'CANCEL_APPROVAL', note: 'Duyệt lại phiếu bị từ chối' },
        adminUser,
      );
      expect(reopenedFromRejected.status).toBe('PENDING');
      const historyMock = (m.prisma as unknown as { attendanceCorrectionHistory: { create: Mock } })
        .attendanceCorrectionHistory;
      expect(historyMock.create).toHaveBeenLastCalledWith({
        data: expect.objectContaining({
          requestId: createdCorr.id,
          action: 'UPDATED',
          note: 'Duyệt lại phiếu bị từ chối',
          snapshot: expect.objectContaining({
            operation: 'CANCEL_APPROVAL',
            statusBefore: 'REJECTED',
            statusAfter: 'PENDING',
          }),
        }),
      });

      // 2) ATTENDANCE: REJECTED -> cancelApproval (Duyệt lại) -> PENDING
      m.setAttendanceRows([
        {
          id: 'att-rej-1',
          employeeId: 'emp-1',
          workDate: new Date('2026-12-04T00:00:00.000Z'),
          checkInAt: new Date('2026-12-04T01:00:00.000Z'),
          checkOutAt: null,
          checkInLocationId: 'loc-a1',
          checkOutLocationId: null,
          approvalStatus: 'REJECTED',
          exceptionType: 'GPS_UNAVAILABLE',
          approvalRequestNote: 'Lỗi GPS ngoài cửa hàng',
          approvalUpdate: {
            items: [{ type: 'GPS_UNAVAILABLE', decision: 'REJECTED', branchLocationId: 'loc-a1' }],
            appliesTo: 'CHECK_IN',
          },
          approvalEvidencePhotoUrls: [],
          manualWorkScheduleId: null,
          manualWorkScheduleName: null,
          approvalReviewedAt: new Date('2026-12-04T02:00:00.000Z'),
          approvalReviewedById: 'user-admin',
          approvalReviewNote: 'Từ chối',
          deviceInfo: null,
          createdAt: new Date('2026-12-04T01:00:00.000Z'),
          employee: baseEmp,
          sessions: [],
        },
      ]);

      const reopenedAtt = await controller.reviewWorkApprovalRequest(
        'attendance',
        'att-rej-1',
        { decision: 'CANCEL_APPROVAL', note: 'Mở duyệt lại phiếu từ chối' },
        adminUser,
      );
      expect(reopenedAtt.status).toBe('PENDING');
    });
  });
});
