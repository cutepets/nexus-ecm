import { vi } from 'vitest';
import type { FcmPushService } from '../../core/notification/fcm-push.service';
import type { NotificationService } from '../../core/notification/notification.service';
import type { PrismaService } from '../../core/prisma/prisma.service';
import {
  CheckoutReminderDispatcher,
  type CheckoutReminderPayload,
  InAppCheckoutReminderChannel,
} from './checkout-reminder-channel';
import { FcmCheckoutReminderChannel } from './fcm-checkout-reminder.channel';

describe('FcmCheckoutReminderChannel + CheckoutReminderDispatcher', () => {
  const samplePayload: CheckoutReminderPayload = {
    attendanceId: 'att-1',
    attendanceSessionId: 'sess-1',
    employeeId: 'emp-1',
    userId: 'user-1',
    employeeName: 'Nguyen Van A',
    workDate: '2026-12-13',
    shiftSequence: 1,
    shiftName: 'Ca sáng',
    shiftStartTime: '08:00',
    shiftEndTime: '17:00',
    shiftEndAt: new Date('2026-12-13T10:00:00.000Z'),
    stage: 'SHIFT_END',
    title: 'Nhắc chấm ra Ca 1',
    body: 'Đã đến giờ kết thúc Ca 1 (08:00–17:00).',
    actionUrl: '/dashboard/cham-cong',
  };

  function createDispatcher(fcmConfigured: boolean, fcmSent = 1) {
    const createDispatch = vi.fn().mockImplementation(async ({ data }) => ({
      id: `disp-${data.channel}`,
    }));
    const deleteDispatch = vi.fn().mockResolvedValue({ id: 'disp-deleted' });
    const prisma = {
      attendanceCheckoutReminderDispatch: {
        create: createDispatch,
        delete: deleteDispatch,
      },
    } as unknown as PrismaService;

    const notifyUser = vi.fn().mockResolvedValue(undefined);
    const inAppChannel = new InAppCheckoutReminderChannel({
      notifyUser,
    } as unknown as NotificationService);

    const sendToUsersNow = vi.fn().mockResolvedValue({
      configured: fcmConfigured,
      sent: fcmSent,
      removed: 0,
      failed: 0,
      messageIds: fcmSent > 0 ? ['fcm-msg-1'] : [],
    });
    const fcmChannel = new FcmCheckoutReminderChannel({
      isConfigured: () => fcmConfigured,
      sendToUsersNow,
    } as unknown as FcmPushService);

    const dispatcher = new CheckoutReminderDispatcher(prisma, inAppChannel, [fcmChannel]);
    return { dispatcher, notifyUser, sendToUsersNow, createDispatch, deleteDispatch };
  }

  it('safely skips FCM channel when Firebase is disabled while in-app succeeds', async () => {
    const { dispatcher, notifyUser, sendToUsersNow, createDispatch } = createDispatcher(false, 0);

    const outcomes = await dispatcher.dispatch(samplePayload);

    expect(outcomes).toEqual([
      { channel: 'in-app', status: 'sent', externalMessageId: undefined },
      { channel: 'fcm', status: 'skipped', reason: 'disabled' },
    ]);
    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(sendToUsersNow).not.toHaveBeenCalled();
    // Only in-app claimed a dispatch ledger row; disabled FCM did not claim any DB row.
    expect(createDispatch).toHaveBeenCalledTimes(1);
  });

  it('delivers both in-app and FCM channels in parallel with independent idempotency rows when configured', async () => {
    const { dispatcher, notifyUser, sendToUsersNow, createDispatch } = createDispatcher(true, 1);

    const outcomes = await dispatcher.dispatch(samplePayload);

    expect(outcomes).toEqual([
      { channel: 'in-app', status: 'sent', externalMessageId: undefined },
      { channel: 'fcm', status: 'sent', externalMessageId: 'fcm-msg-1' },
    ]);
    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(sendToUsersNow).toHaveBeenCalledWith(
      ['user-1'],
      expect.objectContaining({
        type: 'ATTENDANCE_CHECKOUT_REMINDER',
        title: samplePayload.title,
      }),
    );
    expect(createDispatch).toHaveBeenCalledTimes(2);
  });
});
