import { vi } from 'vitest';
import { AttendanceService } from './attendance.service';
import { DailyAttendanceCalculator } from '../payroll/payslips/daily-attendance.calculator';

describe('Overtime manual schedule flow (pre-shift OT & 4-punch split shift)', () => {
  const storage = {
    putBase64Image: vi.fn(async () => 'attendance/emp-1/evidence.jpg'),
    presignedDownload: vi.fn(async (key: string) => `https://signed.local/${key}`),
    remove: vi.fn(async () => undefined),
  };
  const audit = {
    record: vi.fn(async () => undefined),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('allows pre-shift overtime (15:20-22:01 on 17:00-22:00 shift) via manualScheduleTimes and counts full worked hours', async () => {
    const workDate = new Date('2026-12-04T00:00:00.000Z');
    const checkInAt = new Date('2026-12-04T08:20:00.000Z'); // 15:20 VN
    const checkOutAt = new Date('2026-12-04T15:01:00.000Z'); // 22:01 VN

    let storedAttendance: Record<string, unknown> = {
      id: 'att-1',
      employeeId: 'emp-1',
      workDate,
      checkInAt,
      checkOutAt,
      status: 'PRESENT',
      approvalStatus: 'APPROVED',
      exceptionType: null,
      approvalEvidencePhotoUrls: [],
      approvalUpdate: null,
      manualWorkScheduleId: null,
      manualWorkScheduleName: null,
    };

    const prisma: Record<string, unknown> = {
      companySetting: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'default',
          timezone: 'Asia/Ho_Chi_Minh',
          overtimeTriggerMinutes: 15,
          retroactiveApprovalMaxDays: 0,
        }),
      },
      employee: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Nhân viên A',
          primaryBranchId: 'b-1',
          employmentType: 'PART_TIME',
        }),
        findUnique: vi.fn().mockResolvedValue({
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Nhân viên A',
          primaryBranchId: 'b-1',
          employmentType: 'PART_TIME',
        }),
      },
      timesheetPeriod: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      payslip: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      attendance: {
        findFirst: vi.fn(async () => ({
          ...storedAttendance,
          sessions: [{ sequence: 1, checkInAt, checkOutAt }],
        })),
        findUnique: vi.fn(async () => ({ ...storedAttendance })),
        findUniqueOrThrow: vi.fn(async () => ({ ...storedAttendance })),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          storedAttendance = { ...storedAttendance, ...data };
          return {
            ...storedAttendance,
            employee: { id: 'emp-1', fullName: 'Nhân viên A', employeeNo: 'NV001' },
          };
        }),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma)),
    };

    const service = new AttendanceService(
      prisma as never,
      storage as never,
      audit as never,
      {} as never,
      {} as never,
      {} as never,
      {
        notifyPermission: vi.fn(async () => undefined),
        notifyEmployee: vi.fn(async () => undefined),
      } as never,
    );

    // 1a. Missing evidence photo must fail with 400
    await expect(
      service.createApprovalRequest(
        {
          employeeId: 'emp-1',
          attendanceId: 'att-1',
          workDate: '2026-12-04',
          action: 'REVIEW',
          exceptionType: 'OVERTIME',
          manualScheduleTimes: { startTime: '15:20', endTime: '22:00' },
          note: 'Hướng dẫn Phương Anh tắm mèo ở Nguyễn Khang từ 15h20',
        },
        { actorId: 'user-emp-1' },
      ),
    ).rejects.toThrow('Bắt buộc đính kèm ít nhất 1 ảnh minh chứng');

    // 1. Employee submits pre-shift OT (check-out 22:01 on 17:00-22:00 shift)
    // Item 946: stored decoupled in AttendanceExceptionRequest — NEVER mutates Attendance.approvalStatus!
    const createdExc: Record<string, unknown> = {};
    (prisma as unknown as Record<string, unknown>).attendanceExceptionRequest = {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async () => ({
        ...createdExc,
        employee: { id: 'emp-1', fullName: 'NV 1', employeeNo: 'NV001' },
      })),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(createdExc, {
          id: 'exc-ot-1',
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        });
        return createdExc;
      }),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(createdExc, data);
        return createdExc;
      }),
      findMany: vi.fn(async ({ where }: { where?: { status?: string } }) =>
        where?.status === 'APPROVED' && createdExc.status === 'APPROVED' ? [createdExc] : [],
      ),
    };

    const created = await service.createApprovalRequest(
      {
        employeeId: 'emp-1',
        attendanceId: 'att-1',
        workDate: '2026-12-04',
        action: 'REVIEW',
        exceptionType: 'OVERTIME',
        manualScheduleTimes: { startTime: '15:20', endTime: '22:00' },
        note: 'Hướng dẫn Phương Anh tắm mèo ở Nguyễn Khang từ 15h20',
        evidencePhotos: ['data:image/jpeg;base64,img1'],
      },
      { actorId: 'user-emp-1' },
    );

    expect(storedAttendance.approvalStatus).toBe('APPROVED');
    expect(created.approvalStatus).toBe('PENDING');
    expect(createdExc.status).toBe('PENDING');
    expect(createdExc.manualScheduleTimes).toEqual({ startTime: '15:20', endTime: '22:00' });

    // 2. Manager approves directly without needing overtimeApprovedMinutes
    await service.reviewApproval(
      created.id,
      { decision: 'APPROVED', note: 'Đồng ý ca 15:20-22:00' },
      { actorId: 'user-admin' },
    );

    expect(createdExc.status).toBe('APPROVED');
    expect(createdExc.manualScheduleTimes).toEqual({ startTime: '15:20', endTime: '22:00' });

    // 3. DailyAttendanceCalculator records full 400 mins (15:20 -> 22:00) instead of 300 mins (17:00 -> 22:00)
    const calculator = new DailyAttendanceCalculator({} as never);
    const computed = calculator.computeDay({
      employeeId: 'emp-1',
      workDate,
      schedule: {
        id: 'manual',
        name: 'Thủ công',
        startTime: '15:20',
        endTime: '22:00',
        secondStartTime: null,
        secondEndTime: null,
      },
      scheduleSource: 'MANUAL_TIMES',
      attendance: {
        id: 'att-1',
        employeeId: 'emp-1',
        workDate,
        checkInAt,
        checkOutAt,
        approvalStatus: 'APPROVED',
        latePenaltyWaived: false,
        approvalUpdate: storedAttendance.approvalUpdate,
        sessions: [{ checkInAt, checkOutAt }],
      },
      config: {
        timezone: 'Asia/Ho_Chi_Minh',
        workUnitMode: 'HOURLY',
        latePenaltyPerMinute: 0,
        missingPunchPenalty: 0,
        weekendDays: [0, 6],
        employmentType: 'PART_TIME',
      },
    });

    expect(computed.regularWorkedMinutes).toBe(400); // 6h40m instead of 5h
    expect(computed.workedMinutes).toBe(400);
    expect(computed.lateMinutes).toBe(0);
    expect(computed.earlyLeaveMinutes).toBe(0);
  });

  it('supports 4-punch (Ca 1 + Ca 2) manual schedule times on OVERTIME', async () => {
    const workDate = new Date('2026-12-05T00:00:00.000Z');
    const in1 = new Date('2026-12-05T01:00:00.000Z'); // 08:00 VN
    const out1 = new Date('2026-12-05T05:00:00.000Z'); // 12:00 VN
    const in2 = new Date('2026-12-05T07:00:00.000Z'); // 14:00 VN
    const out2 = new Date('2026-12-05T15:00:00.000Z'); // 22:00 VN

    const calculator = new DailyAttendanceCalculator({} as never);
    const computed = calculator.computeDay({
      employeeId: 'emp-1',
      workDate,
      schedule: {
        id: 'manual',
        name: 'Thủ công',
        startTime: '08:00',
        endTime: '12:00',
        secondStartTime: '14:00',
        secondEndTime: '22:00',
      },
      scheduleSource: 'MANUAL_TIMES',
      attendance: {
        id: 'att-2',
        employeeId: 'emp-1',
        workDate,
        checkInAt: in1,
        checkOutAt: out2,
        approvalStatus: 'APPROVED',
        latePenaltyWaived: false,
        approvalUpdate: {
          manualScheduleTimes: {
            startTime: '08:00',
            endTime: '12:00',
            secondStartTime: '14:00',
            secondEndTime: '22:00',
          },
        },
        sessions: [
          { checkInAt: in1, checkOutAt: out1 },
          { checkInAt: in2, checkOutAt: out2 },
        ],
      },
      config: {
        timezone: 'Asia/Ho_Chi_Minh',
        workUnitMode: 'HOURLY',
        latePenaltyPerMinute: 0,
        missingPunchPenalty: 0,
        weekendDays: [0, 6],
        employmentType: 'PART_TIME',
      },
    });

    expect(computed.regularWorkedMinutes).toBe(240 + 480); // 4h + 8h = 12h (720 mins)
    expect(computed.workedMinutes).toBe(720);
    expect(computed.lateMinutes).toBe(0);
    expect(computed.earlyLeaveMinutes).toBe(0);
  });

  it('forbids proposedCheckIn/proposedCheckOut on OVERTIME & WRONG_SCHEDULE, allows manualScheduleTimes on both without touching punch sessions', async () => {
    const workDate = new Date('2026-12-04T00:00:00.000Z');
    const checkInAt = new Date('2026-12-04T08:20:00.000Z'); // 15:20 VN (missing checkOutAt)

    let storedSession: {
      id: string;
      attendanceId: string;
      sequence: number;
      checkInAt: Date;
      checkOutAt: Date | null;
    } | null = {
      id: 'sess-1',
      attendanceId: 'att-missing',
      sequence: 1,
      checkInAt,
      checkOutAt: null,
    };

    let storedAttendance: Record<string, unknown> = {
      id: 'att-missing',
      employeeId: 'emp-1',
      workDate,
      checkInAt,
      checkOutAt: null,
      status: 'PRESENT',
      approvalStatus: 'APPROVED',
      exceptionType: null,
      approvalEvidencePhotoUrls: [],
      approvalUpdate: null,
      manualWorkScheduleId: null,
      manualWorkScheduleName: null,
    };

    const upsertDay = vi.fn(async () => ({ id: 'roster-day-1' }));

    const prisma: Record<string, unknown> = {
      companySetting: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'default',
          timezone: 'Asia/Ho_Chi_Minh',
          overtimeTriggerMinutes: 15,
          retroactiveApprovalMaxDays: 0,
        }),
      },
      branch: {
        count: vi.fn().mockResolvedValue(1),
      },
      employee: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Nhân viên A',
          primaryBranchId: 'b-1',
          employmentType: 'PART_TIME',
        }),
        findUnique: vi.fn().mockResolvedValue({
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Nhân viên A',
          primaryBranchId: 'b-1',
          employmentType: 'PART_TIME',
        }),
      },
      timesheetPeriod: { findMany: vi.fn().mockResolvedValue([]) },
      payslip: { findMany: vi.fn().mockResolvedValue([]) },
      attendanceSession: {
        findUnique: vi.fn(
          async ({ where }: { where: { attendanceId_sequence?: { sequence: number } } }) =>
            where.attendanceId_sequence?.sequence === 1 ? storedSession : null,
        ),
        findMany: vi.fn(async () => (storedSession ? [storedSession] : [])),
        update: vi.fn(async ({ data }: { data: { checkInAt: Date; checkOutAt: Date | null } }) => {
          storedSession = storedSession ? { ...storedSession, ...data } : null;
          return storedSession;
        }),
      },
      attendance: {
        findFirst: vi.fn(async () => ({
          ...storedAttendance,
          sessions: storedSession ? [storedSession] : [],
        })),
        findUnique: vi.fn(async () => ({
          ...storedAttendance,
          sessions: storedSession ? [storedSession] : [],
        })),
        findUniqueOrThrow: vi.fn(async () => ({ ...storedAttendance })),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          storedAttendance = { ...storedAttendance, ...data };
          return {
            ...storedAttendance,
            employee: { id: 'emp-1', fullName: 'Nhân viên A', employeeNo: 'NV001' },
          };
        }),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma)),
    };

    const service = new AttendanceService(
      prisma as never,
      storage as never,
      audit as never,
      {} as never,
      {
        resolve: vi.fn(async () => ({
          workSchedule: {
            id: 'sched-evening',
            name: 'Ca chiều',
            startTime: '17:00',
            endTime: '22:00',
            secondStartTime: null,
            secondEndTime: null,
          },
        })),
      } as never,
      { upsertDay } as never,
      {
        notifyPermission: vi.fn(async () => undefined),
        notifyEmployee: vi.fn(async () => undefined),
      } as never,
    );

    // 1. Sending proposedCheckIn / proposedCheckOut on OVERTIME or WRONG_SCHEDULE is rejected 400
    await expect(
      service.createApprovalRequest(
        {
          employeeId: 'emp-1',
          attendanceId: 'att-missing',
          workDate: '2026-12-04',
          action: 'REVIEW',
          exceptionType: 'OVERTIME',
          manualScheduleTimes: { startTime: '15:20', endTime: '22:00' },
          proposedCheckIn: '2026-12-04T08:20:00.000Z',
          proposedCheckOut: '2026-12-04T15:00:00.000Z',
          note: 'Cố tình gửi giờ In/Out trong đơn làm thêm',
          evidencePhotos: ['data:image/jpeg;base64,img1'],
        },
        { actorId: 'user-emp-1' },
        { now: new Date('2026-12-05T03:00:00.000Z') },
      ),
    ).rejects.toThrow('Chỉ đơn quên chấm, bù công hoặc lỗi ứng dụng mới được đề xuất giờ In/Out');

    // 2. WRONG_SCHEDULE supports manualScheduleTimes (special custom shift) without workScheduleId or In/Out punches
    const createdWsExc: Record<string, unknown> = {};
    (prisma as unknown as Record<string, unknown>).attendanceExceptionRequest = {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async () => ({
        ...createdWsExc,
        employee: { id: 'emp-1', fullName: 'NV 1', employeeNo: 'NV001' },
      })),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(createdWsExc, {
          id: 'exc-ws-1',
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        });
        return createdWsExc;
      }),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(createdWsExc, data);
        return createdWsExc;
      }),
    };

    const createdWs = await service.createApprovalRequest(
      {
        employeeId: 'emp-1',
        attendanceId: 'att-missing',
        workDate: '2026-12-04',
        action: 'REVIEW',
        exceptionType: 'WRONG_SCHEDULE',
        manualScheduleTimes: { startTime: '06:30', endTime: '14:30' },
        workScheduleBranchIds: ['b-1'],
        note: 'Báo ca đặc biệt kiểm kho sáng sớm',
        evidencePhotos: ['data:image/jpeg;base64,img1'],
      },
      { actorId: 'user-emp-1' },
      { now: new Date('2026-12-05T03:00:00.000Z') },
    );

    await service.reviewApproval(
      createdWs.id,
      { decision: 'APPROVED', note: 'Duyệt ca đặc biệt 06:30-14:30' },
      { actorId: 'user-admin' },
    );

    // Item 946 Hard Invariant 1: Never overwrite EmployeeDailySchedule or Attendance on request approval.
    expect(upsertDay).not.toHaveBeenCalled();
    expect(createdWsExc.status).toBe('APPROVED');
    expect(createdWsExc.manualScheduleTimes).toEqual({ startTime: '06:30', endTime: '14:30' });
    // Actual punch session was NOT fabricated or overwritten
    expect(storedSession?.checkOutAt).toBeNull();
  });
});
