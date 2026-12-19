import { ForbiddenException } from '@nestjs/common';
import { vi } from 'vitest';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import type { AuditService } from '../../core/audit/audit.service';
import type { PrismaService } from '../../core/prisma/prisma.service';
import { MANAGER_PREVIEW_SCOPES, STAFF_PREVIEW_SCOPES } from '../rbac/role-preview.guard';
import { NotificationsService } from './notifications.service';

function createPrismaMock() {
  return {
    notification: {
      findMany: vi.fn(),
      count: vi.fn(),
      updateMany: vi.fn(),
      createMany: vi.fn(),
    },
    branch: {
      findFirst: vi.fn(),
    },
    user: {
      findMany: vi.fn(),
    },
  };
}

describe('NotificationsService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists notifications with pagination, total, unreadCount, normalized fields, and strips legacy /dashboard/chat links', async () => {
    const prisma = createPrismaMock();
    const createdAt = new Date('2026-12-10T10:00:00.000Z');
    prisma.notification.findMany.mockResolvedValueOnce([
      {
        id: 'notif-1',
        userId: 'user-1',
        type: 'ANNOUNCEMENT',
        title: 'Thông báo ca làm',
        body: 'Cập nhật lịch tuần mới',
        data: { link: '/dashboard/lich-lam-viec' },
        channel: 'IN_APP',
        isRead: false,
        createdAt,
      },
      {
        id: 'notif-2',
        userId: 'user-1',
        type: 'CHAT_MESSAGE',
        title: 'Tin nhắn cũ',
        body: 'Nội dung cũ',
        data: { link: '/dashboard/chat/room-1', actionUrl: '/dashboard/chat' },
        channel: 'IN_APP',
        isRead: true,
        createdAt,
      },
    ]);
    prisma.notification.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);

    const service = new NotificationsService(prisma as unknown as PrismaService);
    const res = await service.list('user-1', { filter: 'all', page: 1, limit: 20 });

    expect(res.total).toBe(2);
    expect(res.unreadCount).toBe(1);
    expect(res.page).toBe(1);
    expect(res.limit).toBe(20);
    expect(res.items[0]).toMatchObject({
      id: 'notif-1',
      title: 'Thông báo ca làm',
      body: 'Cập nhật lịch tuần mới',
      message: 'Cập nhật lịch tuần mới',
      isRead: false,
      readAt: null,
      link: '/dashboard/lich-lam-viec',
      actionUrl: '/dashboard/lich-lam-viec',
    });
    expect(res.items[1]).toMatchObject({
      id: 'notif-2',
      isRead: true,
      link: null,
      actionUrl: null,
    });
    expect(res.items[1].readAt).toBe(createdAt.toISOString());
  });

  it('returns both count and unreadCount on unreadCount()', async () => {
    const prisma = createPrismaMock();
    prisma.notification.count.mockResolvedValueOnce(4);
    const service = new NotificationsService(prisma as unknown as PrismaService);

    await expect(service.unreadCount('user-1')).resolves.toEqual({ count: 4, unreadCount: 4 });
    expect(prisma.notification.count).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        isRead: false,
        type: { notIn: ['PAYROLL_UPCOMING', 'PAYROLL_OVERDUE'] },
      },
    });
  });

  it('excludes deprecated unclosed-payroll warnings (PAYROLL_UPCOMING, PAYROLL_OVERDUE) in list() queries', async () => {
    const prisma = createPrismaMock();
    prisma.notification.findMany.mockResolvedValueOnce([]);
    prisma.notification.count.mockResolvedValueOnce(0).mockResolvedValueOnce(0);
    const service = new NotificationsService(prisma as unknown as PrismaService);

    await service.list('user-1', { filter: 'all', page: 1, limit: 20 });

    expect(prisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'user-1',
          type: { notIn: ['PAYROLL_UPCOMING', 'PAYROLL_OVERDUE'] },
        }),
      }),
    );
  });

  it('allows Admin to broadcast to ALL active users and records audit log', async () => {
    const prisma = createPrismaMock();
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    prisma.user.findMany.mockResolvedValueOnce([{ id: 'u1' }, { id: 'u2' }, { id: 'u3' }]);
    prisma.notification.createMany.mockResolvedValueOnce({ count: 3 });

    const service = new NotificationsService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );
    const adminUser: RequestUser = {
      id: 'user-admin',
      email: 'admin@nexus.local',
      roles: ['admin'],
      permissions: ['notification:read'],
      isSuperAdmin: true,
    };

    const result = await service.broadcast(
      {
        title: 'Họp toàn công ty',
        message: '17:00 thứ Sáu tại trụ sở chính',
        targetScope: 'ALL',
        link: '/dashboard/chat', // must be stripped
      },
      adminUser,
      { actorId: 'user-admin' },
    );

    expect(result).toEqual({ recipientCount: 3, targetScope: 'ALL', branchId: null });
    expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
    const createdRows = prisma.notification.createMany.mock.calls[0][0].data;
    expect(createdRows).toHaveLength(3);
    expect(createdRows[0].data.link).toBeUndefined();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CREATE',
        entity: 'NotificationBroadcast',
      }),
    );
  });

  it('locks Manager (including Admin previewing as MANAGER) to own branchId and rejects ALL or other branch with 403', async () => {
    const prisma = createPrismaMock();
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    prisma.user.findMany.mockResolvedValueOnce([{ id: 'u-branch-1' }, { id: 'u-branch-2' }]);
    prisma.notification.createMany.mockResolvedValueOnce({ count: 2 });

    const service = new NotificationsService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );
    const previewManager: RequestUser = {
      id: 'user-admin',
      email: 'admin@nexus.local',
      roles: ['manager'],
      permissions: Object.keys(MANAGER_PREVIEW_SCOPES),
      permissionScopes: { ...MANAGER_PREVIEW_SCOPES },
      branchId: 'branch-nk',
      primaryBranchId: 'branch-nk',
      isSuperAdmin: false,
    };

    // Trying ALL -> 403
    await expect(
      service.broadcast({ title: 'Test', message: 'Body', targetScope: 'ALL' }, previewManager, {
        actorId: 'user-admin',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Trying another branch -> 403
    await expect(
      service.broadcast(
        { title: 'Test', message: 'Body', targetScope: 'BRANCH', branchId: 'branch-other' },
        previewManager,
        { actorId: 'user-admin' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Own branch -> succeeds
    const res = await service.broadcast(
      { title: 'Lịch trực NK', message: 'Kiểm tra ca sáng', targetScope: 'BRANCH' },
      previewManager,
      { actorId: 'user-admin' },
    );
    expect(res).toEqual({
      recipientCount: 2,
      targetScope: 'BRANCH',
      branchId: 'branch-nk',
    });
  });

  it('rejects Staff (and Admin previewing as STAFF) with 403 Forbidden', async () => {
    const prisma = createPrismaMock();
    const service = new NotificationsService(prisma as unknown as PrismaService);
    const previewStaff: RequestUser = {
      id: 'user-admin',
      email: 'admin@nexus.local',
      roles: ['employee'],
      permissions: Object.keys(STAFF_PREVIEW_SCOPES),
      permissionScopes: { ...STAFF_PREVIEW_SCOPES },
      branchId: 'branch-nk',
      primaryBranchId: 'branch-nk',
      isSuperAdmin: false,
    };

    await expect(
      service.broadcast(
        { title: 'Test', message: 'Body', targetScope: 'BRANCH', branchId: 'branch-nk' },
        previewStaff,
        { actorId: 'user-admin' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
