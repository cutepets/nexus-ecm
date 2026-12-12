import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from './notification.service';
import { buildWebPushPayload } from './web-push.payload.util';
import { type WebPushSender, WebPushService } from './web-push.service';

function createPrismaMock() {
  return {
    pushSubscription: {
      upsert: vi.fn(),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    notification: {
      groupBy: vi.fn().mockResolvedValue([]),
    },
  };
}

function createSenderMock() {
  return {
    setVapidDetails: vi.fn<WebPushSender['setVapidDetails']>(),
    sendNotification: vi
      .fn<WebPushSender['sendNotification']>()
      .mockResolvedValue({ statusCode: 201 }),
  };
}

describe('buildWebPushPayload', () => {
  it('redacts sensitive payroll and security payloads so amounts never leak on the lock screen', () => {
    const payslip = buildWebPushPayload(
      {
        type: 'PAYSLIP_PUBLISHED',
        eventKey: 'PAYSLIP_PUBLISHED',
        title: 'Phiếu lương tháng 12/2026 đã sẵn sàng',
        body: 'Xin chào An, phiếu lương thực nhận 15.250.000 đ đã được phát hành.',
      },
      { webUrl: 'https://hr.petshophanoi.com', unreadCount: 3 },
    );

    expect(payslip.web_push).toBe(8030);
    expect(payslip.notification.title).toBe('Thông báo bảng lương mới');
    expect(payslip.notification.body).toBe('Chạm để mở ứng dụng và xem chi tiết.');
    expect(payslip.notification.body).not.toContain('15.250.000');
    expect(payslip.notification.navigate).toBe('https://hr.petshophanoi.com/dashboard/bang-luong');
    expect(payslip.notification.app_badge).toBe('3');
    expect(payslip.notification.data.url).toBe('/dashboard/bang-luong');

    const rewardPenalty = buildWebPushPayload({
      type: 'REWARD_PENALTY_APPROVED',
      title: 'Thưởng KPI 500.000 đ',
      body: 'Phiếu thưởng 500.000 đ đã duyệt',
      data: { slipId: 'slip-99' },
    });
    expect(rewardPenalty.notification.title).toBe('Thông báo thưởng phạt mới');
    expect(rewardPenalty.notification.body).not.toContain('500.000');
    expect(rewardPenalty.notification.data.url).toBe('/dashboard/thuong-phat/slip-99');
  });

  it('omits Declarative Web Push navigate on non-HTTPS local origins and strips unsafe links', () => {
    const payload = buildWebPushPayload(
      {
        type: 'ANNOUNCEMENT',
        title: 'Lịch họp chi nhánh',
        body: 'Họp giao ban 9h sáng thứ Hai.',
        data: { link: 'https://evil.example/phish' },
      },
      { webUrl: 'http://localhost:3100' },
    );

    expect(payload.web_push).toBeUndefined();
    expect(payload.notification.navigate).toBeUndefined();
    expect(payload.notification.title).toBe('Lịch họp chi nhánh');
    expect(payload.notification.body).toBe('Họp giao ban 9h sáng thứ Hai.');
    expect(payload.notification.data.url).toBe('/dashboard/thong-bao');
  });
});

describe('WebPushService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('stays cleanly disabled when VAPID keys are absent or subject is invalid', () => {
    const prisma = createPrismaMock();
    const sender = createSenderMock();

    const missingKeys = new WebPushService(prisma as unknown as PrismaService, {
      sender,
      env: {},
    });
    expect(missingKeys.getPublicKey()).toEqual({ enabled: false, publicKey: null });
    expect(sender.setVapidDetails).not.toHaveBeenCalled();

    const badSubject = new WebPushService(prisma as unknown as PrismaService, {
      sender,
      env: {
        VAPID_PUBLIC_KEY: 'pub-key',
        VAPID_PRIVATE_KEY: 'priv-key',
        VAPID_SUBJECT: 'http://localhost:4100',
      },
    });
    expect(badSubject.getPublicKey()).toEqual({ enabled: false, publicKey: null });
    expect(sender.setVapidDetails).not.toHaveBeenCalled();
  });

  it('upserts HTTPS subscriptions and scopes unsubscribe to the current user', async () => {
    const prisma = createPrismaMock();
    const sender = createSenderMock();
    prisma.pushSubscription.upsert.mockResolvedValueOnce({
      id: 'sub-1',
      endpoint: 'https://web.push.apple.com/Q123',
      lastSeenAt: new Date(),
    });
    prisma.pushSubscription.deleteMany.mockResolvedValueOnce({ count: 1 });

    const service = new WebPushService(prisma as unknown as PrismaService, {
      sender,
      env: {
        VAPID_PUBLIC_KEY: 'pub-key',
        VAPID_PRIVATE_KEY: 'priv-key',
        VAPID_SUBJECT: 'mailto:admin@petshophanoi.com',
      },
    });

    await expect(
      service.subscribe('user-1', {
        endpoint: 'http://insecure.example/push',
        p256dh: 'k1',
        auth: 'a1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const subResult = await service.subscribe('user-1', {
      endpoint: 'https://web.push.apple.com/Q123',
      p256dh: 'p256dh-key',
      auth: 'auth-secret',
      userAgent: 'Mozilla/5.0 (iPhone)',
    });
    expect(subResult).toEqual({ subscribed: true, id: 'sub-1' });
    expect(prisma.pushSubscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { endpoint: 'https://web.push.apple.com/Q123' },
        update: expect.objectContaining({ userId: 'user-1', disabledAt: null }),
      }),
    );

    const unsubResult = await service.unsubscribe('user-1', 'https://web.push.apple.com/Q123');
    expect(unsubResult).toEqual({ unsubscribed: true, deletedCount: 1 });
    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', endpoint: 'https://web.push.apple.com/Q123' },
    });
  });

  it('removes 410/404 expired subscriptions and retries transient 503 failures once', async () => {
    const prisma = createPrismaMock();
    const sender = createSenderMock();

    prisma.pushSubscription.findMany.mockResolvedValueOnce([
      {
        id: 'sub-expired',
        userId: 'user-1',
        endpoint: 'https://web.push.apple.com/expired',
        p256dh: 'p1',
        auth: 'a1',
      },
      {
        id: 'sub-flaky',
        userId: 'user-2',
        endpoint: 'https://web.push.apple.com/flaky',
        p256dh: 'p2',
        auth: 'a2',
      },
    ]);
    prisma.notification.groupBy.mockResolvedValueOnce([{ userId: 'user-2', _count: { _all: 2 } }]);

    sender.sendNotification
      .mockRejectedValueOnce(Object.assign(new Error('Gone'), { statusCode: 410 }))
      .mockRejectedValueOnce(Object.assign(new Error('Service Unavailable'), { statusCode: 503 }))
      .mockResolvedValueOnce({ statusCode: 201 });

    const service = new WebPushService(prisma as unknown as PrismaService, {
      sender,
      retryDelayMs: 5,
      env: {
        VAPID_PUBLIC_KEY: 'pub-key',
        VAPID_PRIVATE_KEY: 'priv-key',
        VAPID_SUBJECT: 'mailto:admin@petshophanoi.com',
        WEB_URL: 'https://hr.petshophanoi.com',
      },
    });

    const res = await service.sendToUsersNow(['user-1', 'user-2'], {
      type: 'ANNOUNCEMENT',
      title: 'Thông báo chung',
      body: 'Kiểm tra lịch trực ngày mai.',
    });

    expect(res).toEqual({ sent: 1, removed: 1, failed: 0 });
    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({
      where: { id: 'sub-expired' },
    });
    expect(prisma.pushSubscription.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['sub-flaky'] } },
      }),
    );
    expect(sender.sendNotification).toHaveBeenCalledTimes(3);

    service.onModuleDestroy();
  });

  it('triggers non-blocking Web Push enqueue when NotificationService creates an in-app notification', async () => {
    const prisma = {
      notificationChannelSettings: { findUnique: vi.fn().mockResolvedValue(null) },
      notificationTemplate: { findUnique: vi.fn().mockResolvedValue(null) },
      notification: { create: vi.fn().mockResolvedValue({ id: 'n-1' }) },
    };
    const webPushMock = { enqueueSendToUsers: vi.fn() };
    const notifService = new NotificationService(
      prisma as unknown as PrismaService,
      undefined,
      webPushMock as unknown as WebPushService,
    );

    await notifService.notifyUser('user-42', {
      type: 'LEAVE_APPROVED',
      title: 'Đơn nghỉ phép đã duyệt',
      body: 'Đơn ngày 15/12 đã được duyệt.',
      data: { requestId: 'lv-1' },
    });

    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    expect(webPushMock.enqueueSendToUsers).toHaveBeenCalledWith(['user-42'], {
      type: 'LEAVE_APPROVED',
      eventKey: undefined,
      title: 'Đơn nghỉ phép đã duyệt',
      body: 'Đơn ngày 15/12 đã được duyệt.',
      data: { requestId: 'lv-1' },
    });
  });
});
