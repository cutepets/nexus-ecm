import { vi } from 'vitest';
import {
  evaluateAttendanceStatusFlags,
  matchSessionsToShiftSegments,
  resolveDueCheckoutReminderStage,
  resolveShiftSegmentsForWorkDate,
} from './attendance-status.util';
import { AttendanceService } from './attendance.service';

const TZ = 'Asia/Ho_Chi_Minh';
const WORK_DATE = new Date('2026-12-13T00:00:00.000Z');
const vn = (isoLocal: string) => new Date(`${isoLocal}+07:00`);

describe('attendance-status.util (Sai ca & Quên checkout)', () => {
  const dayShift = { startTime: '08:00', endTime: '17:00' };
  const splitShift = {
    startTime: '08:00',
    endTime: '12:00',
    secondStartTime: '14:00',
    secondEndTime: '18:00',
  };
  const overnightShift = { startTime: '22:00', endTime: '06:00' };

  describe('WRONG_SHIFT boundary (|checkIn - shiftStart| > 40 minutes)', () => {
    it('does NOT mark WRONG_SHIFT at exact 40 minutes early (07:20 for 08:00 shift)', () => {
      const result = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'PRESENT',
        schedule: dayShift,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-13T07:20:00'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T10:00:00'),
      });
      expect(result.isWrongShift).toBe(false);
      expect(result.statusFlags).toEqual([]);
      expect(result.sessions[0]?.wrongShiftDeviationMinutes).toBe(-40);
    });

    it('marks WRONG_SHIFT at 41 minutes early (07:19 for 08:00 shift)', () => {
      const result = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'PRESENT',
        schedule: dayShift,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-13T07:19:00'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T10:00:00'),
      });
      expect(result.isWrongShift).toBe(true);
      expect(result.wrongShiftMinutes).toBe(-41);
      expect(result.statusFlags).toEqual(['WRONG_SHIFT']);
    });

    it('does NOT mark WRONG_SHIFT at exact 40 minutes late (08:40 for 08:00 shift)', () => {
      const result = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'LATE',
        schedule: dayShift,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-13T08:40:00'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T10:00:00'),
      });
      expect(result.isWrongShift).toBe(false);
      expect(result.statusFlags).toEqual([]);
      expect(result.sessions[0]?.wrongShiftDeviationMinutes).toBe(40);
    });

    it('marks WRONG_SHIFT at 41 minutes late (08:41) and 40m01s late (08:40:01)', () => {
      const late41 = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'LATE',
        schedule: dayShift,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-13T08:41:00'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T10:00:00'),
      });
      expect(late41.isWrongShift).toBe(true);
      expect(late41.wrongShiftMinutes).toBe(41);
      expect(late41.statusFlags).toEqual(['WRONG_SHIFT']);

      const late40m1s = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'LATE',
        schedule: dayShift,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-13T08:40:01'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T10:00:00'),
      });
      expect(late40m1s.isWrongShift).toBe(true);
      expect(late40m1s.wrongShiftMinutes).toBe(41);
    });
  });

  describe('FORGOT_CHECKOUT boundary (now > shiftEnd + 15 minutes)', () => {
    it('does NOT mark FORGOT_CHECKOUT at exact 15 minutes past shift end (17:15:00)', () => {
      const result = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'PRESENT',
        schedule: dayShift,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-13T08:00:00'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T17:15:00'),
      });
      expect(result.isForgotCheckout).toBe(false);
      expect(result.statusFlags).toEqual([]);
    });

    it('marks FORGOT_CHECKOUT after 15 minutes past shift end (17:15:01 and 17:16:00)', () => {
      const at171501 = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'PRESENT',
        schedule: dayShift,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-13T08:00:00'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T17:15:01'),
      });
      expect(at171501.isForgotCheckout).toBe(true);
      expect(at171501.statusFlags).toEqual(['FORGOT_CHECKOUT']);

      const at1716 = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'PRESENT',
        schedule: dayShift,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-13T08:00:00'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T17:16:00'),
      });
      expect(at1716.isForgotCheckout).toBe(true);
      expect(at1716.statusFlags).toEqual(['FORGOT_CHECKOUT']);
    });

    it('clears FORGOT_CHECKOUT when checkOutAt is present', () => {
      const result = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'PRESENT',
        schedule: dayShift,
        sessions: [
          {
            sequence: 1,
            checkInAt: vn('2026-12-13T08:00:00'),
            checkOutAt: vn('2026-12-13T17:05:00'),
          },
        ],
        timezone: TZ,
        now: vn('2026-12-13T20:00:00'),
      });
      expect(result.isForgotCheckout).toBe(false);
      expect(result.statusFlags).toEqual([]);
    });

    it('marks both WRONG_SHIFT and FORGOT_CHECKOUT simultaneously when both apply', () => {
      const result = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'LATE',
        schedule: dayShift,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-13T08:45:00'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T17:20:00'),
      });
      expect(result.isWrongShift).toBe(true);
      expect(result.isForgotCheckout).toBe(true);
      expect(result.statusFlags).toEqual(['WRONG_SHIFT', 'FORGOT_CHECKOUT']);
    });
  });

  describe('Multi-shift (Ca 1 & Ca 2) and overnight shift matching', () => {
    it('matches a single Ca 2 check-in to Ca 2 without false WRONG_SHIFT', () => {
      const result = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'PRESENT',
        schedule: splitShift,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-13T14:05:00'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T18:15:00'),
      });
      expect(result.isWrongShift).toBe(false);
      expect(result.isForgotCheckout).toBe(false);
      expect(result.sessions[0]?.matchedShiftSequence).toBe(2);
      expect(result.sessions[0]?.matchedShiftStartTime).toBe('14:00');
      expect(result.sessions[0]?.matchedShiftEndTime).toBe('18:00');

      const overdue = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'PRESENT',
        schedule: splitShift,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-13T14:05:00'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T18:16:00'),
      });
      expect(overdue.isForgotCheckout).toBe(true);
    });

    it('evaluates Ca 1 and Ca 2 independently when both sessions exist', () => {
      const result = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'PRESENT',
        schedule: splitShift,
        sessions: [
          {
            sequence: 1,
            checkInAt: vn('2026-12-13T08:00:00'),
            checkOutAt: vn('2026-12-13T12:00:00'),
          },
          {
            sequence: 2,
            checkInAt: vn('2026-12-13T13:15:00'), // 45m early for Ca 2 (14:00)
            checkOutAt: null,
          },
        ],
        timezone: TZ,
        now: vn('2026-12-13T18:20:00'),
      });
      expect(result.sessions[0]?.isWrongShift).toBe(false);
      expect(result.sessions[0]?.isForgotCheckout).toBe(false);
      expect(result.sessions[1]?.matchedShiftSequence).toBe(2);
      expect(result.sessions[1]?.isWrongShift).toBe(true);
      expect(result.sessions[1]?.isForgotCheckout).toBe(true);
      expect(result.statusFlags).toEqual(['WRONG_SHIFT', 'FORGOT_CHECKOUT']);
    });

    it('handles overnight shift (22:00 - 06:00 next day) accurately across midnight', () => {
      const nightWorkDate = new Date('2026-12-12T00:00:00.000Z');
      const segments = resolveShiftSegmentsForWorkDate(nightWorkDate, overnightShift, TZ);
      expect(segments).toHaveLength(1);
      expect(segments[0].isOvernight).toBe(true);
      expect(segments[0].startAt.toISOString()).toBe(vn('2026-12-12T22:00:00').toISOString());
      expect(segments[0].endAt.toISOString()).toBe(vn('2026-12-13T06:00:00').toISOString());

      // Exact 40m early (21:20) and exact 15m past end (06:15 next day) -> both false
      const atBoundary = evaluateAttendanceStatusFlags({
        workDate: nightWorkDate,
        status: 'PRESENT',
        schedule: overnightShift,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-12T21:20:00'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T06:15:00'),
      });
      expect(atBoundary.isWrongShift).toBe(false);
      expect(atBoundary.isForgotCheckout).toBe(false);

      // 41m late (22:41) and 16m past end (06:16 next day) -> both true
      const pastBoundary = evaluateAttendanceStatusFlags({
        workDate: nightWorkDate,
        status: 'LATE',
        schedule: overnightShift,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-12T22:41:00'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T06:16:00'),
      });
      expect(pastBoundary.isWrongShift).toBe(true);
      expect(pastBoundary.isForgotCheckout).toBe(true);
    });
  });

  describe('Approved leave and unscheduled days', () => {
    it('suppresses WRONG_SHIFT and FORGOT_CHECKOUT on approved leave days', () => {
      const result = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'PRESENT',
        hasApprovedLeave: true,
        schedule: dayShift,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-13T11:00:00'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T20:00:00'),
      });
      expect(result.isWrongShift).toBe(false);
      expect(result.isForgotCheckout).toBe(false);
      expect(result.statusFlags).toEqual([]);
    });

    it('suppresses WRONG_SHIFT and FORGOT_CHECKOUT when employee has no scheduled shift', () => {
      const result = evaluateAttendanceStatusFlags({
        workDate: WORK_DATE,
        status: 'PRESENT',
        schedule: null,
        sessions: [{ sequence: 1, checkInAt: vn('2026-12-13T11:00:00'), checkOutAt: null }],
        timezone: TZ,
        now: vn('2026-12-13T20:00:00'),
      });
      expect(result.isWrongShift).toBe(false);
      expect(result.isForgotCheckout).toBe(false);
      expect(result.statusFlags).toEqual([]);
    });

    it('computes reminder stages cleanly at shift end, +15m boundary, +16m, and past window', () => {
      const shiftEnd = vn('2026-12-13T17:00:00');
      expect(resolveDueCheckoutReminderStage(shiftEnd, vn('2026-12-13T16:59:59'))).toBeNull();
      expect(resolveDueCheckoutReminderStage(shiftEnd, vn('2026-12-13T17:00:00'))).toBe(
        'SHIFT_END',
      );
      expect(resolveDueCheckoutReminderStage(shiftEnd, vn('2026-12-13T17:15:00'))).toBe(
        'SHIFT_END',
      );
      expect(resolveDueCheckoutReminderStage(shiftEnd, vn('2026-12-13T17:15:01'))).toBe(
        'OVERDUE_15M',
      );
      expect(resolveDueCheckoutReminderStage(shiftEnd, vn('2026-12-13T17:16:00'))).toBe(
        'OVERDUE_15M',
      );
      expect(resolveDueCheckoutReminderStage(shiftEnd, vn('2026-12-14T10:00:00'))).toBeNull();
    });

    it('matches extra sessions cleanly when session count exceeds scheduled segments', () => {
      const segments = resolveShiftSegmentsForWorkDate(WORK_DATE, dayShift, TZ);
      const matched = matchSessionsToShiftSegments(
        [
          {
            sequence: 1,
            checkInAt: vn('2026-12-13T08:00:00'),
            checkOutAt: vn('2026-12-13T12:00:00'),
          },
          {
            sequence: 2,
            checkInAt: vn('2026-12-13T13:00:00'),
            checkOutAt: vn('2026-12-13T17:00:00'),
          },
        ],
        segments,
      );
      expect(matched).toHaveLength(2);
      expect(matched[0].segment?.sequence).toBe(1);
      expect(matched[1].segment?.sequence).toBe(1);
    });
  });
});

describe('AttendanceService.list() filtering for WRONG_SHIFT and FORGOT_CHECKOUT', () => {
  const pastWorkDate = new Date('2026-12-10T00:00:00.000Z');
  const schedule = {
    id: 'sched-1',
    name: 'Ca hành chính',
    startTime: '08:00',
    endTime: '17:00',
    secondStartTime: null,
    secondEndTime: null,
  };

  function makeService(records: Array<Record<string, unknown>>, approvedLeaves: unknown[] = []) {
    const prisma = {
      attendance: {
        findMany: vi.fn().mockResolvedValue(records),
      },
      branchLocation: { findMany: vi.fn().mockResolvedValue([]) },
      attendanceCorrectionRequest: { findMany: vi.fn().mockResolvedValue([]) },
      employeeWorkScheduleAssignment: {
        findMany: vi.fn().mockResolvedValue([
          {
            employeeId: 'emp-1',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            effectiveTo: null,
            weekdays: [],
            workSchedule: schedule,
          },
          {
            employeeId: 'emp-2',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            effectiveTo: null,
            weekdays: [],
            workSchedule: schedule,
          },
        ]),
      },
      employeeDailySchedule: { findMany: vi.fn().mockResolvedValue([]) },
      employeeScheduleOverride: { findMany: vi.fn().mockResolvedValue([]) },
      companySetting: { findUnique: vi.fn().mockResolvedValue({ timezone: TZ }) },
      employmentTypePolicy: { findMany: vi.fn().mockResolvedValue([]) },
      leaveRequest: { findMany: vi.fn().mockResolvedValue(approvedLeaves) },
      workSchedule: { findMany: vi.fn().mockResolvedValue([]) },
      workRosterMonth: { findMany: vi.fn().mockResolvedValue([]) },
    };

    const service = new AttendanceService(
      prisma as unknown as ConstructorParameters<typeof AttendanceService>[0],
      { presignedDownload: vi.fn() } as unknown as ConstructorParameters<
        typeof AttendanceService
      >[1],
      {} as unknown as ConstructorParameters<typeof AttendanceService>[2],
      {} as unknown as ConstructorParameters<typeof AttendanceService>[3],
      {} as unknown as ConstructorParameters<typeof AttendanceService>[4],
      { list: vi.fn().mockResolvedValue({ entries: [] }) } as unknown as ConstructorParameters<
        typeof AttendanceService
      >[5],
      {} as unknown as ConstructorParameters<typeof AttendanceService>[6],
    );
    return { service, prisma };
  }

  const baseRecords = [
    {
      id: 'att-ok',
      employeeId: 'emp-1',
      workDate: pastWorkDate,
      checkInAt: vn('2026-12-10T08:05:00'),
      checkOutAt: vn('2026-12-10T17:05:00'),
      status: 'PRESENT',
      approvalStatus: 'APPROVED',
      approvalEvidencePhotoUrls: [],
      latePenaltyWaived: false,
      employee: { id: 'emp-1', fullName: 'NV 1', employeeNo: 'NV01', employmentType: 'FULL_TIME' },
      sessions: [
        {
          id: 's-ok',
          sequence: 1,
          checkInAt: vn('2026-12-10T08:05:00'),
          checkOutAt: vn('2026-12-10T17:05:00'),
          checkInLocationId: null,
          checkOutLocationId: null,
          checkInPhotoUrl: null,
          checkOutPhotoUrl: null,
          checkOutUpdateCount: 0,
        },
      ],
    },
    {
      id: 'att-both',
      employeeId: 'emp-2',
      workDate: pastWorkDate,
      checkInAt: vn('2026-12-10T08:45:00'), // 45m late -> WRONG_SHIFT
      checkOutAt: null, // missing checkout -> FORGOT_CHECKOUT (kept null!)
      status: 'LATE',
      approvalStatus: 'APPROVED',
      approvalEvidencePhotoUrls: [],
      latePenaltyWaived: false,
      employee: { id: 'emp-2', fullName: 'NV 2', employeeNo: 'NV02', employmentType: 'FULL_TIME' },
      sessions: [
        {
          id: 's-both',
          sequence: 1,
          checkInAt: vn('2026-12-10T08:45:00'),
          checkOutAt: null,
          checkInLocationId: null,
          checkOutLocationId: null,
          checkInPhotoUrl: null,
          checkOutPhotoUrl: null,
          checkOutUpdateCount: 0,
        },
      ],
    },
  ];

  it('filters by WRONG_SHIFT and keeps checkOutAt null for FORGOT_CHECKOUT records', async () => {
    const { service } = makeService(baseRecords);

    const wrongShiftRows = await service.list({ status: 'WRONG_SHIFT', date: '2026-12-10' });
    expect(wrongShiftRows).toHaveLength(1);
    expect(wrongShiftRows[0].id).toBe('att-both');
    expect(wrongShiftRows[0].isWrongShift).toBe(true);
    expect(wrongShiftRows[0].isForgotCheckout).toBe(true);
    expect(wrongShiftRows[0].statusFlags).toEqual(['WRONG_SHIFT', 'FORGOT_CHECKOUT']);
    expect(wrongShiftRows[0].checkOutAt).toBeNull();

    const forgotRows = await service.list({ status: 'FORGOT_CHECKOUT', date: '2026-12-10' });
    expect(forgotRows).toHaveLength(1);
    expect(forgotRows[0].id).toBe('att-both');
    expect(forgotRows[0].checkOutAt).toBeNull();
  });

  it('excludes records on approved leave when filtering by WRONG_SHIFT or FORGOT_CHECKOUT', async () => {
    const { service } = makeService(baseRecords, [
      { employeeId: 'emp-2', startDate: pastWorkDate, endDate: pastWorkDate },
    ]);

    const wrongShiftRows = await service.list({ status: 'WRONG_SHIFT', date: '2026-12-10' });
    expect(wrongShiftRows).toHaveLength(0);

    const forgotRows = await service.list({ status: 'FORGOT_CHECKOUT', date: '2026-12-10' });
    expect(forgotRows).toHaveLength(0);
  });

  it('enforces SELF scopeEmployeeId in Prisma where clause when filtering virtual statuses', async () => {
    const { service, prisma } = makeService([baseRecords[1]]);

    await service.list({ status: 'FORGOT_CHECKOUT', date: '2026-12-10' }, 'emp-2');
    expect(prisma.attendance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employeeId: 'emp-2',
        }),
      }),
    );
  });
});
