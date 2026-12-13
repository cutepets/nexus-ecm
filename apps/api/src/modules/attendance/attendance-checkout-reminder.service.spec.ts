import { vi } from 'vitest';
import { AttendanceCheckoutReminderService } from './attendance-checkout-reminder.service';
import {
  type CheckoutReminderChannelAdapter,
  CheckoutReminderDispatcher,
  InAppCheckoutReminderChannel,
} from './checkout-reminder-channel';

const TZ = 'Asia/Ho_Chi_Minh';
const vn = (isoLocal: string) => new Date(`${isoLocal}+07:00`);

type DispatchRow = {
  id: string;
  attendanceSessionId: string;
  stage: 'SHIFT_END' | 'OVERDUE_15M';
  channel: string;
};

function createHarness(options?: {
  openSessions?: Array<Record<string, unknown>>;
  dailySchedules?: Array<Record<string, unknown>>;
  overrides?: Array<Record<string, unknown>>;
  assignments?: Array<Record<string, unknown>>;
  rosterMonths?: Array<{ monthStart: Date }>;
  approvedLeaves?: Array<{ employeeId: string; startDate: Date; endDate: Date }>;
  extraChannels?: CheckoutReminderChannelAdapter[];
}) {
  const dispatchedRows: DispatchRow[] = [];
  let idSeq = 1;

  const notifyUser = vi.fn().mockResolvedValue(undefined);
  const prisma = {
    companySetting: { findUnique: vi.fn().mockResolvedValue({ timezone: TZ }) },
    attendanceSession: {
      findMany: vi.fn().mockImplementation(async () => options?.openSessions ?? []),
    },
    leaveRequest: {
      findMany: vi.fn().mockImplementation(async () => options?.approvedLeaves ?? []),
    },
    employeeDailySchedule: {
      findMany: vi.fn().mockImplementation(async () => options?.dailySchedules ?? []),
    },
    employeeScheduleOverride: {
      findMany: vi.fn().mockImplementation(async () => options?.overrides ?? []),
    },
    employeeWorkScheduleAssignment: {
      findMany: vi.fn().mockImplementation(async () => options?.assignments ?? []),
    },
    workRosterMonth: {
      findMany: vi.fn().mockImplementation(async () => options?.rosterMonths ?? []),
    },
    workSchedule: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    attendanceCheckoutReminderDispatch: {
      findMany: vi.fn().mockImplementation(async () => [...dispatchedRows]),
      create: vi.fn().mockImplementation(async ({ data }: { data: Omit<DispatchRow, 'id'> }) => {
        const dup = dispatchedRows.find(
          (row) =>
            row.attendanceSessionId === data.attendanceSessionId &&
            row.stage === data.stage &&
            row.channel === data.channel,
        );
        if (dup) {
          const err = new Error('Unique constraint failed') as Error & { code: string };
          err.code = 'P2002';
          throw err;
        }
        const row: DispatchRow = {
          id: `disp-${idSeq++}`,
          attendanceSessionId: data.attendanceSessionId,
          stage: data.stage,
          channel: data.channel,
        };
        dispatchedRows.push(row);
        return { id: row.id };
      }),
      delete: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
        const idx = dispatchedRows.findIndex((row) => row.id === where.id);
        if (idx >= 0) dispatchedRows.splice(idx, 1);
        return { id: where.id };
      }),
    },
  };

  const inAppChannel = new InAppCheckoutReminderChannel({
    notifyUser,
  } as unknown as ConstructorParameters<typeof InAppCheckoutReminderChannel>[0]);
  const dispatcher = new CheckoutReminderDispatcher(
    prisma as unknown as ConstructorParameters<typeof CheckoutReminderDispatcher>[0],
    inAppChannel,
    options?.extraChannels,
  );
  const service = new AttendanceCheckoutReminderService(
    prisma as unknown as ConstructorParameters<typeof AttendanceCheckoutReminderService>[0],
    dispatcher,
  );

  return { service, dispatcher, prisma, notifyUser, dispatchedRows };
}

describe('AttendanceCheckoutReminderService & Channel Adapters', () => {
  const workDate = new Date('2026-12-13T00:00:00.000Z');
  const daySchedule = {
    id: 'ws-day',
    name: 'Ca hành chính',
    startTime: '08:00',
    endTime: '17:00',
    secondStartTime: null,
    secondEndTime: null,
  };

  function makeOpenSession(params?: {
    sessionId?: string;
    attendanceId?: string;
    employeeId?: string;
    userId?: string;
    workDate?: Date;
    sequence?: number;
    checkInAt?: Date;
    allSessions?: Array<{ id: string; sequence: number; checkInAt: Date; checkOutAt: Date | null }>;
  }) {
    const sessionId = params?.sessionId ?? 'sess-1';
    const attendanceId = params?.attendanceId ?? 'att-1';
    const employeeId = params?.employeeId ?? 'emp-1';
    const userId = params?.userId ?? 'user-1';
    const wd = params?.workDate ?? workDate;
    const sequence = params?.sequence ?? 1;
    const checkInAt = params?.checkInAt ?? vn('2026-12-13T08:00:00');
    const sessions = params?.allSessions ?? [
      { id: sessionId, sequence, checkInAt, checkOutAt: null },
    ];
    return {
      id: sessionId,
      attendanceId,
      sequence,
      checkInAt,
      checkOutAt: null,
      attendance: {
        id: attendanceId,
        employeeId,
        workDate: wd,
        status: 'PRESENT',
        approvalStatus: 'APPROVED',
        approvalUpdate: null,
        manualWorkScheduleId: null,
        manualWorkScheduleName: null,
        employee: {
          id: employeeId,
          userId,
          fullName: 'Nguyễn Văn A',
          phone: '0901234567',
        },
        sessions,
      },
    };
  }

  it('sends Stage 1 at shift end, skips exact +15m, sends Stage 2 at +16m, and never sends a 3rd reminder across restarts', async () => {
    const openSessions = [makeOpenSession()];
    const assignments = [
      {
        employeeId: 'emp-1',
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
        weekdays: [],
        workSchedule: daySchedule,
      },
    ];
    const { service, prisma, notifyUser, dispatchedRows } = createHarness({
      openSessions,
      assignments,
    });

    // 16:59 -> before shift end -> no reminder
    const beforeEnd = await service.runOnce(vn('2026-12-13T16:59:00'));
    expect(beforeEnd.sent).toBe(0);
    expect(notifyUser).not.toHaveBeenCalled();

    // 17:00 -> exact shift end -> Stage 1 (SHIFT_END) fires once
    const atEnd = await service.runOnce(vn('2026-12-13T17:00:00'));
    expect(atEnd.sent).toBe(1);
    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(notifyUser).toHaveBeenLastCalledWith(
      'user-1',
      expect.objectContaining({
        type: 'ATTENDANCE_CHECKOUT_REMINDER',
        data: expect.objectContaining({
          stage: 'SHIFT_END',
          actionUrl: '/dashboard/cham-cong',
          attendanceSessionId: 'sess-1',
        }),
      }),
    );

    // 17:15:00 -> exact 15m -> Stage 1 already sent, Stage 2 NOT due yet
    const at15m = await service.runOnce(vn('2026-12-13T17:15:00'));
    expect(at15m.sent).toBe(0);
    expect(notifyUser).toHaveBeenCalledTimes(1);

    // 17:16:00 -> >15m -> Stage 2 (OVERDUE_15M) fires once
    const at16m = await service.runOnce(vn('2026-12-13T17:16:00'));
    expect(at16m.sent).toBe(1);
    expect(notifyUser).toHaveBeenCalledTimes(2);
    expect(notifyUser).toHaveBeenLastCalledWith(
      'user-1',
      expect.objectContaining({
        type: 'ATTENDANCE_CHECKOUT_REMINDER',
        data: expect.objectContaining({
          stage: 'OVERDUE_15M',
          actionUrl: '/dashboard/cham-cong?requestCorrection=1&workDate=2026-12-13',
        }),
      }),
    );

    // Simulate server restart with a brand new service instance sharing the same DB ledger
    const restartedInApp = new InAppCheckoutReminderChannel({
      notifyUser,
    } as unknown as ConstructorParameters<typeof InAppCheckoutReminderChannel>[0]);
    const restartedDispatcher = new CheckoutReminderDispatcher(
      prisma as unknown as ConstructorParameters<typeof CheckoutReminderDispatcher>[0],
      restartedInApp,
    );
    const restartedService = new AttendanceCheckoutReminderService(
      prisma as unknown as ConstructorParameters<typeof AttendanceCheckoutReminderService>[0],
      restartedDispatcher,
    );

    const afterRestart = await restartedService.runOnce(vn('2026-12-13T17:20:00'));
    expect(afterRestart.sent).toBe(0);
    expect(notifyUser).toHaveBeenCalledTimes(2);
    expect(dispatchedRows).toHaveLength(2);
  });

  it('does NOT remind employees who already checked out, have approved leave, or have no shift', async () => {
    // 1) Already checked out -> openSessions query returns empty
    const checkedOutHarness = createHarness({ openSessions: [] });
    expect((await checkedOutHarness.service.runOnce(vn('2026-12-13T17:20:00'))).sent).toBe(0);
    expect(checkedOutHarness.notifyUser).not.toHaveBeenCalled();

    // 2) Approved leave on workDate
    const leaveHarness = createHarness({
      openSessions: [makeOpenSession()],
      assignments: [
        {
          employeeId: 'emp-1',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: null,
          weekdays: [],
          workSchedule: daySchedule,
        },
      ],
      approvedLeaves: [{ employeeId: 'emp-1', startDate: workDate, endDate: workDate }],
    });
    expect((await leaveHarness.service.runOnce(vn('2026-12-13T17:20:00'))).sent).toBe(0);
    expect(leaveHarness.notifyUser).not.toHaveBeenCalled();

    // 3) No shift scheduled (roster month generated, day has no dailySchedule)
    const noShiftHarness = createHarness({
      openSessions: [makeOpenSession()],
      assignments: [
        {
          employeeId: 'emp-1',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: null,
          weekdays: [],
          workSchedule: daySchedule,
        },
      ],
      rosterMonths: [{ monthStart: new Date('2026-12-01T00:00:00.000Z') }],
    });
    expect((await noShiftHarness.service.runOnce(vn('2026-12-13T17:20:00'))).sent).toBe(0);
    expect(noShiftHarness.notifyUser).not.toHaveBeenCalled();
  });

  it('reminds only Ca 2 when Ca 1 is already checked out on a split shift', async () => {
    const splitSchedule = {
      id: 'ws-split',
      name: 'Ca gãy',
      startTime: '08:00',
      endTime: '12:00',
      secondStartTime: '14:00',
      secondEndTime: '18:00',
    };
    const openSessionCa2 = makeOpenSession({
      sessionId: 'sess-2',
      sequence: 2,
      checkInAt: vn('2026-12-13T14:00:00'),
      allSessions: [
        {
          id: 'sess-1',
          sequence: 1,
          checkInAt: vn('2026-12-13T08:00:00'),
          checkOutAt: vn('2026-12-13T12:05:00'),
        },
        {
          id: 'sess-2',
          sequence: 2,
          checkInAt: vn('2026-12-13T14:00:00'),
          checkOutAt: null,
        },
      ],
    });

    const { service, notifyUser } = createHarness({
      openSessions: [openSessionCa2],
      assignments: [
        {
          employeeId: 'emp-1',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: null,
          weekdays: [],
          workSchedule: splitSchedule,
        },
      ],
    });

    // At 12:20 (Ca 1 already checked out, Ca 2 hasn't ended) -> 0 reminders
    expect((await service.runOnce(vn('2026-12-13T12:20:00'))).sent).toBe(0);
    // At 18:00 (Ca 2 ends) -> Stage 1 for Ca 2
    expect((await service.runOnce(vn('2026-12-13T18:00:00'))).sent).toBe(1);
    expect(notifyUser).toHaveBeenLastCalledWith(
      'user-1',
      expect.objectContaining({
        title: 'Nhắc chấm ra Ca 2',
        data: expect.objectContaining({ shiftSequence: 2, stage: 'SHIFT_END' }),
      }),
    );
  });

  it('handles overnight shift (22:00 - 06:00) ending the next morning', async () => {
    const yesterday = new Date('2026-12-12T00:00:00.000Z');
    const overnightSchedule = {
      id: 'ws-night',
      name: 'Ca đêm',
      startTime: '22:00',
      endTime: '06:00',
      secondStartTime: null,
      secondEndTime: null,
    };
    const { service, notifyUser } = createHarness({
      openSessions: [
        makeOpenSession({
          workDate: yesterday,
          checkInAt: vn('2026-12-12T22:00:00'),
        }),
      ],
      assignments: [
        {
          employeeId: 'emp-1',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: null,
          weekdays: [],
          workSchedule: overnightSchedule,
        },
      ],
    });

    expect((await service.runOnce(vn('2026-12-13T05:59:00'))).sent).toBe(0);
    expect((await service.runOnce(vn('2026-12-13T06:00:00'))).sent).toBe(1);
    expect((await service.runOnce(vn('2026-12-13T06:16:00'))).sent).toBe(1);
    expect(notifyUser).toHaveBeenCalledTimes(2);
  });

  it('dispatches through plugged-in custom channel adapters (e.g. future Zalo) with independent per-channel idempotency', async () => {
    const zaloSend = vi.fn().mockResolvedValue({
      delivered: true,
      channel: 'zalo-mock',
      externalMessageId: 'zns-001',
    });
    const mockZaloChannel: CheckoutReminderChannelAdapter = {
      channelKey: 'zalo-mock',
      isEnabled: () => true,
      send: zaloSend,
    };

    const { service, notifyUser, dispatchedRows } = createHarness({
      openSessions: [makeOpenSession()],
      assignments: [
        {
          employeeId: 'emp-1',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: null,
          weekdays: [],
          workSchedule: daySchedule,
        },
      ],
      extraChannels: [mockZaloChannel],
    });

    const first = await service.runOnce(vn('2026-12-13T17:00:00'));
    expect(first.sent).toBe(2); // 1 in-app + 1 zalo-mock
    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(zaloSend).toHaveBeenCalledTimes(1);
    expect(zaloSend).toHaveBeenCalledWith(
      expect.objectContaining({
        employeePhone: '0901234567',
        stage: 'SHIFT_END',
      }),
    );
    expect(dispatchedRows.map((r) => r.channel).sort()).toEqual(['in-app', 'zalo-mock']);

    // Re-running at 17:01 is idempotent for both channels
    const second = await service.runOnce(vn('2026-12-13T17:01:00'));
    expect(second.sent).toBe(0);
    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(zaloSend).toHaveBeenCalledTimes(1);
  });
});
