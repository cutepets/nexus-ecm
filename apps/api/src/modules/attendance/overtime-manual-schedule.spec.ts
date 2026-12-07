import { AttendanceService } from './attendance.service';
import { DailyAttendanceCalculator } from '../payroll/payslips/daily-attendance.calculator';

describe('Overtime manual schedule flow (pre-shift OT & 4-punch split shift)', () => {
  const storage = {
    putBase64Image: jest.fn(async () => 'attendance/emp-1/evidence.jpg'),
    presignedDownload: jest.fn(async (key: string) => `https://signed.local/${key}`),
    remove: jest.fn(async () => undefined),
  };
  const audit = {
    record: jest.fn(async () => undefined),
  };

  beforeEach(() => {
    jest.clearAllMocks();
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
        findUnique: jest.fn().mockResolvedValue({
          id: 'default',
          timezone: 'Asia/Ho_Chi_Minh',
          overtimeTriggerMinutes: 15,
          retroactiveApprovalMaxDays: 0,
        }),
      },
      employee: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Nhân viên A',
          primaryBranchId: 'b-1',
          employmentType: 'PART_TIME',
        }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Nhân viên A',
          primaryBranchId: 'b-1',
          employmentType: 'PART_TIME',
        }),
      },
      timesheetPeriod: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      payslip: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      attendance: {
        findFirst: jest.fn(async () => ({
          ...storedAttendance,
          sessions: [{ sequence: 1, checkInAt, checkOutAt }],
        })),
        findUnique: jest.fn(async () => ({ ...storedAttendance })),
        findUniqueOrThrow: jest.fn(async () => ({ ...storedAttendance })),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          storedAttendance = { ...storedAttendance, ...data };
          return {
            ...storedAttendance,
            employee: { id: 'emp-1', fullName: 'Nhân viên A', employeeNo: 'NV001' },
          };
        }),
      },
      $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma)),
    };

    const service = new AttendanceService(
      prisma as never,
      storage as never,
      audit as never,
      {} as never,
      {} as never,
      {} as never,
      {
        notifyPermission: jest.fn(async () => undefined),
        notifyEmployee: jest.fn(async () => undefined),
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

    // 1. Employee submits pre-shift OT (check-out 22:01 on 17:00-22:00 shift -> previously failed 400!)
    await service.createApprovalRequest(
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

    expect(storedAttendance.approvalStatus).toBe('PENDING');
    expect(storedAttendance.approvalUpdate).toMatchObject({
      items: [
        {
          type: 'OVERTIME',
          decision: 'PENDING',
          manualScheduleTimes: { startTime: '15:20', endTime: '22:00' },
        },
      ],
    });

    // 2. Manager approves directly without needing overtimeApprovedMinutes
    await service.reviewApproval(
      'att-1',
      { decision: 'APPROVED', note: 'Đồng ý ca 15:20-22:00' },
      { actorId: 'user-admin' },
    );

    expect(storedAttendance.approvalStatus).toBe('APPROVED');
    expect(storedAttendance.manualWorkScheduleName).toBe('Thủ công');
    expect(storedAttendance.approvalUpdate).toMatchObject({
      manualScheduleTimes: { startTime: '15:20', endTime: '22:00' },
      items: [
        expect.objectContaining({
          type: 'OVERTIME',
          decision: 'APPROVED',
          manualScheduleTimes: { startTime: '15:20', endTime: '22:00' },
        }),
      ],
    });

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

  it('requires proposedCheckIn/proposedCheckOut when OVERTIME, WRONG_SCHEDULE, or LATE_ARRIVAL has missing punches, and syncs session on approval', async () => {
    const workDate = new Date('2026-12-04T00:00:00.000Z');
    const checkInAt = new Date('2026-12-04T08:20:00.000Z'); // 15:20 VN (missing checkOutAt!)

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

    const prisma: Record<string, unknown> = {
      companySetting: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'default',
          timezone: 'Asia/Ho_Chi_Minh',
          overtimeTriggerMinutes: 15,
          retroactiveApprovalMaxDays: 0,
        }),
      },
      employee: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Nhân viên A',
          primaryBranchId: 'b-1',
          employmentType: 'PART_TIME',
        }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Nhân viên A',
          primaryBranchId: 'b-1',
          employmentType: 'PART_TIME',
        }),
      },
      timesheetPeriod: { findMany: jest.fn().mockResolvedValue([]) },
      payslip: { findMany: jest.fn().mockResolvedValue([]) },
      attendanceSession: {
        findUnique: jest.fn(async ({ where }: { where: { attendanceId_sequence?: { sequence: number } } }) =>
          where.attendanceId_sequence?.sequence === 1 ? storedSession : null,
        ),
        findMany: jest.fn(async () => (storedSession ? [storedSession] : [])),
        update: jest.fn(async ({ data }: { data: { checkInAt: Date; checkOutAt: Date | null } }) => {
          storedSession = storedSession ? { ...storedSession, ...data } : null;
          return storedSession;
        }),
      },
      attendance: {
        findFirst: jest.fn(async () => ({
          ...storedAttendance,
          sessions: storedSession ? [storedSession] : [],
        })),
        findUnique: jest.fn(async () => ({
          ...storedAttendance,
          sessions: storedSession ? [storedSession] : [],
        })),
        findUniqueOrThrow: jest.fn(async () => ({ ...storedAttendance })),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          storedAttendance = { ...storedAttendance, ...data };
          return {
            ...storedAttendance,
            employee: { id: 'emp-1', fullName: 'Nhân viên A', employeeNo: 'NV001' },
          };
        }),
      },
      $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma)),
    };

    const service = new AttendanceService(
      prisma as never,
      storage as never,
      audit as never,
      {} as never,
      {
        resolve: jest.fn(async () => ({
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
      {} as never,
      {
        notifyPermission: jest.fn(async () => undefined),
        notifyEmployee: jest.fn(async () => undefined),
      } as never,
    );

    // Without proposedCheckOut on missing checkOutAt -> rejected 400
    await expect(
      service.createApprovalRequest(
        {
          employeeId: 'emp-1',
          attendanceId: 'att-missing',
          workDate: '2026-12-04',
          action: 'REVIEW',
          exceptionType: 'OVERTIME',
          manualScheduleTimes: { startTime: '15:20', endTime: '22:00' },
          note: 'Làm thêm nhưng quên bấm chấm ra',
          evidencePhotos: ['data:image/jpeg;base64,img1'],
        },
        { actorId: 'user-emp-1' },
        { now: new Date('2026-12-05T03:00:00.000Z') },
      ),
    ).rejects.toThrow('Ngày chấm thiếu bắt buộc nhập đủ giờ vào và giờ ra');

    // With proposedCheckOut + evidencePhotos -> succeeds and reviewApproval fills session checkOutAt!
    await service.createApprovalRequest(
      {
        employeeId: 'emp-1',
        attendanceId: 'att-missing',
        workDate: '2026-12-04',
        action: 'REVIEW',
        exceptionType: 'OVERTIME',
        manualScheduleTimes: { startTime: '15:20', endTime: '22:00' },
        proposedCheckIn: '2026-12-04T08:20:00.000Z',
        proposedCheckOut: '2026-12-04T15:00:00.000Z',
        note: 'Làm thêm nhưng quên bấm chấm ra lúc 22:00',
        evidencePhotos: ['data:image/jpeg;base64,img1'],
      },
      { actorId: 'user-emp-1' },
      { now: new Date('2026-12-05T03:00:00.000Z') },
    );

    await service.reviewApproval(
      'att-missing',
      { decision: 'APPROVED', note: 'Duyệt làm thêm và bổ sung giờ ra' },
      { actorId: 'user-admin' },
    );

    expect(storedSession?.checkOutAt).toEqual(new Date('2026-12-04T15:00:00.000Z'));
    expect(storedAttendance.checkOutAt).toEqual(new Date('2026-12-04T15:00:00.000Z'));
    expect(storedAttendance.manualWorkScheduleName).toBe('Thủ công');
  });
});
